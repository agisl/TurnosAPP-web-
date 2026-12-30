package com.islablanco.turnos

import android.util.Base64
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID
import java.util.concurrent.TimeUnit

data class SwissConfig(
    val tipoDoc: String,
    val documento: String,
    val password: String,
    val contrato: String,   // vacío = autodetectar
    val inte: String,       // vacío = autodetectar
    val plan: String,       // vacío = autodetectar / SMG20
    val modalidad: String,
    val days: Int,
    val apiKey: String,
)

class SwissClient(private val c: SwissConfig) {
    private val base = "https://mobile.swissmedical.com.ar/api-smg"
    private val ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    class Prestador(
        val id: String,
        val nombre: String,
        val tipo: String,
        val especialidades: List<Pair<String, String>>,
    )

    class Result(val slots: List<Slot>, val sample: String, val errors: List<String>, val info: String)

    private class Session(val token: String, val json: JSONObject)
    private class Entry(val path: String, val key: String, val value: String)
    private class Ctx(val token: String, val contrato: String, val inte: String, val plan: String)

    private var cached: Ctx? = null

    private val contratoKeys = setOf("contra", "contrato", "contrato_afiliado", "contratoafiliado", "nrocontrato", "nro_contrato", "numerocontrato")
    private val inteKeys = setOf("inte", "inte_afiliado", "inteafiliado", "integrante", "nrointegrante")
    private val planKeys = setOf("plan", "codigoplan", "codigo_plan", "cod_plan", "plan_codigo")

    // ---------------- HTTP ----------------

    private fun builder(url: String, token: String? = null): Request.Builder {
        val b = Request.Builder().url(url)
            .header("accept", "application/json")
            .header("accept-language", "es-AR,es;q=0.9")
            .header("Referer", "https://app.swissmedical.com.ar/")
            .header("Origin", "https://app.swissmedical.com.ar")
            .header("User-Agent", ua)
        if (token != null) b.header("authorization", "Bearer $token")
        return b
    }

    private fun urlOf(path: String, params: List<Pair<String, String>>): HttpUrl {
        val b = "$base$path".toHttpUrl().newBuilder()
        for ((k, v) in params) b.addQueryParameter(k, v)
        return b.build()
    }

    private fun getText(url: HttpUrl, token: String): String {
        val req = builder(url.toString(), token).get().build()
        http.newCall(req).execute().use { resp ->
            val text = (resp.body?.string() ?: "").trim()
            if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}: ${text.take(160)}")
            return text
        }
    }

    private fun toArr(text: String): JSONArray {
        if (text.isEmpty()) return JSONArray()
        if (text.startsWith("[")) return JSONArray(text)
        val o = JSONObject(text)
        return o.optJSONArray("contenido") ?: o.optJSONArray("turnos") ?: JSONArray()
    }

    // ---------------- Login y datos del afiliado ----------------

    private fun findToken(o: JSONObject): String? {
        for (k in listOf("token", "accessToken", "access_token", "authorization")) {
            val v = o.optString(k, "")
            if (v.isNotEmpty() && v != "null") return v.removePrefix("Bearer ")
        }
        val d = o.optJSONObject("data")
        if (d != null) {
            val v = d.optString("token", "")
            if (v.isNotEmpty() && v != "null") return v
        }
        return null
    }

    private fun login(): Session {
        val device = JSONObject()
            .put("bloqueado", false)
            .put("recordar", true)
            .put("deviceid", UUID.randomUUID().toString())
            .put("messagingid", "")
            .put("devicename", "Win32")
            .put("platform", "web")
        val body = JSONObject()
            .put("apiKey", c.apiKey)
            .put("tipodoc", c.tipoDoc)
            .put("usrLoginName", JSONObject.NULL)
            .put("documento", c.documento)
            .put("password", c.password)
            .put("device", device)
            .put("recaptchaResponse", JSONObject.NULL)
            .put("recaptchaSiteKey", JSONObject.NULL)
            .put("recaptchaAction", JSONObject.NULL)
        val req = builder("$base/v0/auth-login")
            .post(body.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()
        http.newCall(req).execute().use { resp ->
            val text = resp.body?.string() ?: ""
            if (!resp.isSuccessful) {
                throw IllegalStateException("Login Swiss Medical falló (HTTP ${resp.code}). Revisá documento y contraseña.")
            }
            val json = JSONObject(text)
            val token = findToken(json)
                ?: throw IllegalStateException("Login OK pero no encontré el token en la respuesta.")
            return Session(token, json)
        }
    }

    private fun flatten(o: Any?, path: String, out: MutableList<Entry>) {
        when (o) {
            is JSONObject -> {
                val ks = o.keys()
                while (ks.hasNext()) {
                    val k = ks.next()
                    flatten(o.opt(k), if (path.isEmpty()) k else "$path.$k", out)
                }
            }
            is JSONArray -> {
                for (i in 0 until minOf(o.length(), 3)) flatten(o.opt(i), "$path[$i]", out)
            }
            else -> out.add(
                Entry(path, path.substringAfterLast('.').substringBefore('['), o?.toString() ?: "null")
            )
        }
    }

    private fun jwtClaims(token: String): JSONObject? = try {
        val part = token.split(".")[1]
        val bytes = Base64.decode(part, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        JSONObject(String(bytes, Charsets.UTF_8))
    } catch (e: Exception) {
        null
    }

    private fun detect(entries: List<Entry>, names: Set<String>): String? =
        entries.firstOrNull {
            it.key.lowercase() in names && it.value.isNotBlank() && it.value != "null"
        }?.value

    private fun describe(entries: List<Entry>): String {
        val show = listOf("contra", "inte", "prepaga", "afil", "plan", "nro", "numero", "id")
        return entries.take(60).joinToString("\n") { e ->
            val k = e.key.lowercase()
            if (show.any { k.contains(it) } && !k.contains("token")) "${e.path} = ${e.value.take(40)}" else e.path
        }
    }

    /** Código de plan (ej. SMG20) desde la credencial vigente del grupo familiar. */
    private fun planFromCredencial(token: String, prepaga: String, contrato: String, inte: String): String? = try {
        val url = urlOf(
            "/v2/credencial/obtener-vigente-grupo-familiar/prepaga/$prepaga/contra/$contrato",
            listOf("inte" to inte)
        )
        val o = JSONObject(getText(url, token))
        o.optString("planCodi", "").trim().ifEmpty { null }
    } catch (e: Exception) {
        null
    }

    private fun ctx(): Ctx {
        val hit = cached
        if (hit != null) return hit
        val sess = login()
        val entries = ArrayList<Entry>()
        flatten(sess.json, "", entries)
        val claims = jwtClaims(sess.token)
        if (claims != null) flatten(claims, "jwt", entries)

        val contrato = c.contrato.ifBlank {
            detect(entries, contratoKeys) ?: throw IllegalStateException(
                "Login correcto, pero no pude detectar tu contrato de afiliado automáticamente. " +
                    "Cargalo a mano en \"Avanzado\". Campos que devuelve el login:\n" + describe(entries)
            )
        }
        val inte = c.inte.ifBlank { detect(entries, inteKeys) ?: "01" }
        val prepaga = detect(entries, setOf("prepaga")) ?: "0"
        val plan = c.plan.ifBlank {
            planFromCredencial(sess.token, prepaga, contrato, inte)
                ?: entries.firstOrNull {
                    it.key.lowercase() in planKeys && Regex("[A-Za-z]{2,5}\\d{1,4}").matches(it.value)
                }?.value
                ?: "SMG20"
        }
        val built = Ctx(sess.token, contrato, inte, plan)
        cached = built
        return built
    }

    /** Valida login y devuelve un resumen de los datos detectados. */
    fun connect(): String {
        val x = ctx()
        return "Contrato ${x.contrato} · integrante ${x.inte} · plan ${x.plan}"
    }

    // ---------------- Catálogos (con nombres) ----------------

    fun searchPrestadores(q: String): List<Prestador> {
        val x = ctx()
        val text = getText(
            urlOf(
                "/v1/turnos/cartilla/prestadoresPorPlan/obtener",
                listOf(
                    "q" to q, "plan" to x.plan, "contrato" to x.contrato,
                    "integrante" to x.inte, "maximo" to "20", "pagina" to "1"
                )
            ),
            x.token
        )
        val arr = toArr(text)
        val out = ArrayList<Prestador>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val esp = ArrayList<Pair<String, String>>()
            val ea = o.optJSONArray("especialidades")
            if (ea != null) {
                for (j in 0 until ea.length()) {
                    val e = ea.optJSONObject(j) ?: continue
                    esp.add(e.opt("id").toString() to e.optString("descripcion", "").trim())
                }
            }
            out.add(Prestador(o.opt("id").toString(), o.optString("descripcion", "").trim(), o.optString("tipo", ""), esp))
        }
        return out
    }

    fun practicas(idPrestador: String, idEspecialidad: String): List<Pair<String, String>> {
        val x = ctx()
        val text = getText(
            urlOf(
                "/v1/turnos/cartilla/practicasPorPrestador/obtener",
                listOf("idPrestador" to idPrestador, "codigoPlan" to x.plan, "idEspecialidad" to idEspecialidad)
            ),
            x.token
        )
        val arr = toArr(text)
        val out = ArrayList<Pair<String, String>>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(o.opt("id").toString() to o.optString("descripcion", "").trim())
        }
        return out
    }

    fun centros(idPrestacion: String): List<Pair<String, String>> {
        val x = ctx()
        val text = getText(
            urlOf("/v0/maestros/centros", listOf("prestacion" to idPrestacion, "plan" to x.plan)),
            x.token
        )
        val arr = toArr(text)
        val out = ArrayList<Pair<String, String>>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.opt("id").toString()
            val name = o.optString("razon_social", "").ifBlank { o.optString("nombre_abreviado", "") }
            out.add(id to name.ifBlank { "Centro $id" })
        }
        return out
    }

    // ---------------- Turnos ----------------

    private fun params(x: Ctx, s: SwissSearch): MutableList<Pair<String, String>> {
        val l = mutableListOf(
            "id_prestacion_smg" to s.prestacionId,
            "inte_afiliado" to x.inte,
            "contrato_afiliado" to x.contrato,
            "id_modalidad_turno" to c.modalidad,
        )
        if (s.prestadorId.isNotBlank()) l.add("id_prestador" to s.prestadorId)
        if (s.centros.isNotBlank()) l.add("centros_seleccionados" to s.centros)
        return l
    }

    private fun fechasConTurnos(x: Ctx, s: SwissSearch): List<String> {
        val today = LocalDate.now()
        return try {
            val p = params(x, s)
            p.add("fecha_desde" to today.toString())
            p.add("fecha_hasta" to today.plusDays((c.days - 1).toLong()).toString())
            val text = getText(urlOf("/V1.2/turnos/consulta/totalizadoresDeTurnos/obtener", p), x.token)
            val arr = JSONObject(text).optJSONArray("totalizadores") ?: JSONArray()
            val out = ArrayList<String>()
            for (i in 0 until arr.length()) {
                val t = arr.optJSONObject(i) ?: continue
                if (t.optInt("cantidad_turnos", 0) > 0) {
                    val f = t.optString("fecha", "").take(10)
                    if (f.isNotEmpty()) out.add(f)
                }
            }
            out
        } catch (e: Exception) {
            // Si el calendario falla, recorremos día por día.
            (0 until minOf(c.days, 14)).map { today.plusDays(it.toLong()).toString() }
        }
    }

    private fun turnosDelDia(x: Ctx, s: SwissSearch, fecha: String): List<JSONObject> {
        val p = params(x, s)
        p.add("fecha" to fecha)
        val text = getText(urlOf("/V1.2/turnos/consulta/turnosPorDia/obtener", p), x.token)
        val arr = toArr(text)
        val out = ArrayList<JSONObject>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i)
            if (o != null) out.add(o)
        }
        return out
    }

    fun fetch(searches: List<SwissSearch>): Result {
        val x = ctx()
        val slots = LinkedHashMap<String, Slot>()
        val errors = ArrayList<String>()
        var sample = ""
        for (s in searches) {
            try {
                for (f in fechasConTurnos(x, s)) {
                    for (t in turnosDelDia(x, s, f)) {
                        if (sample.isEmpty()) sample = t.toString().take(700)
                        var id = t.optString("id_turno", "")
                        if (id.isEmpty()) id = t.toString().hashCode().toString()
                        val ap = t.optString("apellido_profesional", "").trim()
                        val nom = t.optString("nombre_profesional", "").trim()
                        val prof = listOf(ap, nom).filter { it.isNotBlank() && it != "null" }
                            .joinToString(" ").ifEmpty { s.label }
                        val dir = t.optString("direccion", "").trim()
                        val sede = t.optString("nombre_prestador", "").trim() +
                            if (dir.isNotEmpty() && dir != "null") " ($dir)" else ""
                        val fecha = t.optString("fecha_turno", "").take(10).ifEmpty { f }
                        slots["sm|$id"] = Slot(
                            id = "sm|$id",
                            fecha = fecha,
                            hora = t.optString("hora_turno", "").take(5),
                            who = prof,
                            sede = sede,
                        )
                    }
                }
            } catch (e: Exception) {
                errors.add("${s.label}: ${e.message}")
            }
        }
        return Result(slots.values.toList(), sample, errors, "Contrato ${x.contrato} · plan ${x.plan}")
    }
}
