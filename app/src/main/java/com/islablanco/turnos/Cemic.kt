package com.islablanco.turnos

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.parser.Parser
import java.util.concurrent.TimeUnit

/**
 * Cliente del portal de autogestión de CEMIC (JSF/PrimeFaces).
 * Replica lo que hace el navegador: en cada paso reenvía todos los campos del formulario
 * con sus valores actuales y cambia solo lo que corresponde.
 * Los valores de los profesionales cambian por sesión: se guarda el NOMBRE y se resuelve cada vez.
 */
class CemicClient(private val user: String, private val pass: String) {
    private val base = "https://portaldeautogestion.cemic.edu.ar"
    private val urlWiz = "$base/AGP/pages/turnosonline/nuevoturno.faces"
    private val urlProx = "$base/AGP/pages/turnosonline/proximosturnos.faces"
    private val ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    private val renderTipo = "formPrincipal popupPrestacionSinTurno formPrincipal:mensajePracticaSinTurno"

    private val jar = HashMap<String, MutableList<Cookie>>()
    private val http = OkHttpClient.Builder()
        .cookieJar(object : CookieJar {
            override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
                val list = jar.getOrPut(url.host) { mutableListOf() }
                for (c in cookies) {
                    list.removeAll { it.name == c.name && it.path == c.path }
                    list.add(c)
                }
            }

            override fun loadForRequest(url: HttpUrl): List<Cookie> =
                jar[url.host]?.filter { it.matches(url) } ?: emptyList()
        })
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    class Fetch(val slots: List<Slot>, val errors: List<String>)

    private class Wiz(var vs: String, var doc: Document)
    private class DoctorSel(val name: String, val items: List<Pair<String, String>>) {
        val src: String get() = name.removeSuffix("_input")
    }
    private class Ctx(val w: Wiz, val tipoName: String, val tipoValue: String, val ds: DoctorSel)

    // ---------------- HTTP ----------------

    private fun get(url: String): String {
        val req = Request.Builder().url(url).header("User-Agent", ua).build()
        http.newCall(req).execute().use { return it.body?.string() ?: "" }
    }

    private fun post(url: String, data: Map<String, String>): String {
        val fb = FormBody.Builder()
        for ((k, v) in data) fb.add(k, v)
        val req = Request.Builder().url(url).post(fb.build())
            .header("User-Agent", ua)
            .header("Faces-Request", "partial/ajax")
            .header("X-Requested-With", "XMLHttpRequest")
            .build()
        http.newCall(req).execute().use { return it.body?.string() ?: "" }
    }

    // ---------------- Parseo ----------------

    private fun vsHtml(html: String): String? =
        Jsoup.parse(html).selectFirst("input[name=javax.faces.ViewState]")?.attr("value")

    private fun vsXml(xml: String): String? =
        Regex("<update id=\"[^\"]*ViewState[^\"]*\"><!\\[CDATA\\[(.*?)]]>", RegexOption.DOT_MATCHES_ALL)
            .find(xml)?.groupValues?.get(1)

    /** Junta el HTML de todos los CDATA de una respuesta parcial de JSF. */
    private fun htmlOf(xml: String): String {
        val parts = Regex("<!\\[CDATA\\[(.*?)]]>", RegexOption.DOT_MATCHES_ALL)
            .findAll(xml).map { it.groupValues[1] }.toList()
        return if (parts.isEmpty()) xml else parts.joinToString("\n")
    }

    private fun findButton(doc: Document, word: String, fallback: String): String {
        for (b in doc.select("button")) {
            if (b.text().lowercase().contains(word)) return b.id().ifEmpty { fallback }
        }
        return fallback
    }

    private fun parseDates(xml: String): List<String> {
        val m = Regex("var days = '([^']+)'").find(xml) ?: return emptyList()
        val out = ArrayList<String>()
        for (e in m.groupValues[1].split(";")) {
            val p = e.split(",")
            if (p.size == 2 && p[1] == "disponible-calendar") out.add(p[0])
        }
        return out
    }

    private fun headerDate(xml: String): String =
        Regex("calendario-turnos_input\"[^>]*value=\"([^\"]+)\"").find(xml)?.groupValues?.get(1)
            ?: Regex("Fecha: </span><span[^>]*>([^<]+)</span>").find(xml)?.groupValues?.get(1)
            ?: "?"

    private fun parseTurnos(xml: String, fecha: String): List<Slot> {
        val html = htmlOf(xml)
        var rows = Jsoup.parse(html).select("tr[data-rk]")
        if (rows.isEmpty() && html.contains("data-rk")) {
            rows = Jsoup.parse(html, "", Parser.xmlParser()).select("tr[data-rk]")
        }
        val out = ArrayList<Slot>()
        for (row in rows) {
            val c = row.select("td[role=gridcell]")
            if (c.size >= 4) {
                val hora = c[0].text().replace(" hs.", "").replace("hs.", "").trim()
                val prof = c[1].text().trim()
                val sede = c[3].text().trim()
                out.add(Slot("cemic|$fecha|$hora|$prof|$sede", fecha, hora, prof, sede))
            }
        }
        return out
    }

    private fun readDoctors(doc: Document): DoctorSel {
        for (sel in doc.select("select")) {
            val opts = sel.select("option").filter { it.attr("value").contains("PersonalNotMapped") }
            if (opts.isNotEmpty()) {
                return DoctorSel(
                    sel.attr("name").ifEmpty { sel.id() },
                    opts.map { it.text().trim() to it.attr("value") }
                )
            }
        }
        return DoctorSel("", emptyList())
    }

    private fun selectsDiag(doc: Document): String =
        doc.select("select").take(8).joinToString("; ") { s ->
            s.attr("name").ifEmpty { s.id() } + "[" +
                s.select("option").take(3).joinToString("|") { it.attr("value").takeLast(25) } + "]"
        }

    /** Equivalente a lo que enviaría el navegador: todos los campos del formulario con su valor actual. */
    private fun formFields(doc: Document): LinkedHashMap<String, String> {
        val m = LinkedHashMap<String, String>()
        val form = doc.selectFirst("form#formPrincipal") ?: doc.selectFirst("form") ?: return m
        for (el in form.select("input[name], select[name], textarea[name]")) {
            val name = el.attr("name")
            if (el.tagName() == "select") {
                val opt = el.select("option[selected]").firstOrNull() ?: el.select("option").firstOrNull()
                if (opt != null) m[name] = opt.attr("value")
            } else if (el.tagName() == "textarea") {
                m[name] = el.text()
            } else {
                val t = el.attr("type").lowercase()
                val skip = t in setOf("submit", "button", "image", "file", "reset") ||
                    ((t == "checkbox" || t == "radio") && !el.hasAttr("checked"))
                if (!skip) m[name] = el.attr("value")
            }
        }
        return m
    }

    /** Un paso AJAX del asistente: [valueChange] = cambio de un select; si no, click en un botón. */
    private fun step(
        source: String,
        valueChange: Boolean,
        render: String,
        form: Map<String, String>,
        vs: String,
        over: Map<String, String>,
    ): String {
        val d = LinkedHashMap<String, String>()
        d["javax.faces.partial.ajax"] = "true"
        d["javax.faces.source"] = source
        d["javax.faces.partial.execute"] = "formPrincipal"
        d["javax.faces.partial.render"] = render
        if (valueChange) {
            d["javax.faces.behavior.event"] = "valueChange"
            d["javax.faces.partial.event"] = "change"
        } else {
            d[source] = source
        }
        d.putAll(form)
        d.putAll(over)
        d["formPrincipal"] = "formPrincipal"
        d["javax.faces.ViewState"] = vs
        return post(urlWiz, d)
    }

    // ---------------- Login ----------------

    fun login() {
        val html = get("$base/AGP/")
        val doc = Jsoup.parse(html)
        val formId = doc.selectFirst("form")?.id().orEmpty().ifEmpty { "j_idt8" }
        val userId = doc.selectFirst("input[type=text]")?.id().orEmpty().ifEmpty { "j_idt14" }
        val passId = doc.selectFirst("input[type=password]")?.id().orEmpty().ifEmpty { "j_idt16" }
        val btn = doc.selectFirst("button") ?: doc.selectFirst("input[type=submit]")
        val btnId = btn?.id().orEmpty().ifEmpty { "j_idt18" }
        val vs = vsHtml(html) ?: "stateless"

        val d = LinkedHashMap<String, String>()
        d["javax.faces.partial.ajax"] = "true"
        d["javax.faces.source"] = btnId
        d["javax.faces.partial.execute"] = "@all"
        d[btnId] = btnId
        d[formId] = formId
        d[userId] = user
        d[passId] = pass
        d["javax.faces.ViewState"] = vs
        val loginResp = post("$base/AGP/", d)

        Regex("<redirect url=\"([^\"]+)\"").find(loginResp)?.groupValues?.get(1)?.let { u ->
            val full = if (u.startsWith("http")) u else base + u
            try { get(full) } catch (e: Exception) { }
        }

        val check = get(urlProx)
        val checkDoc = Jsoup.parse(check)
        val hasPass = checkDoc.selectFirst("input[type=password]") != null
        val hasVs = vsHtml(check) != null
        if (!hasVs || hasPass) {
            val msg = Jsoup.parse(htmlOf(loginResp)).text().replace(Regex("\\s+"), " ").trim().take(150)
            throw IllegalStateException(
                "el portal no aceptó el usuario/contraseña (o cambió la página). " +
                    "Título: \"${checkDoc.title()}\"; pide clave: $hasPass; ViewState: $hasVs." +
                    if (msg.isNotEmpty()) " Respuesta: $msg" else ""
            )
        }
    }

    // ---------------- Asistente de turnos ----------------

    private fun openWizard(): Wiz {
        var html = get(urlWiz)
        var doc = Jsoup.parse(html)
        val ready = doc.selectFirst("form#formPrincipal") != null &&
            doc.select("button").any { it.text().lowercase().contains("siguiente") }
        if (!ready) {
            // Si hace falta, iniciamos el asistente desde "Próximos turnos" -> "Nuevo turno".
            val r0 = get(urlProx)
            val vs0 = vsHtml(r0)
            if (vs0 != null) {
                val btnNuevo = findButton(Jsoup.parse(r0), "nuevo", "formPrincipal:j_idt56")
                val d0 = LinkedHashMap<String, String>()
                d0["javax.faces.partial.ajax"] = "true"
                d0["javax.faces.source"] = btnNuevo
                d0["javax.faces.partial.execute"] = "@all"
                d0[btnNuevo] = btnNuevo
                d0["formPrincipal"] = "formPrincipal"
                d0["formPrincipal:j_idt58_scrollState"] = "0,0"
                d0["formPrincipal:tablaTurnosAnteriores_scrollState"] = "0,0"
                d0["javax.faces.ViewState"] = vs0
                post(urlProx, d0)
                html = get(urlWiz)
                doc = Jsoup.parse(html)
            }
        }
        val vs = vsHtml(html) ?: throw IllegalStateException("No pude abrir el asistente de turnos (sin ViewState).")
        return Wiz(vs, doc)
    }

    /** Pasos: cobertura -> tipo de turno (CONSULTA) -> lista de profesionales. */
    private fun toDoctors(): Ctx {
        val w = openWizard()
        val btn = findButton(w.doc, "siguiente", "formPrincipal:j_idt85")
        val r2 = step(btn, false, "formPrincipal", formFields(w.doc), w.vs, emptyMap())
        w.vs = vsXml(r2) ?: w.vs
        w.doc = Jsoup.parse(htmlOf(r2))

        var tipoName = ""
        var tipoValue = ""
        for (sel in w.doc.select("select")) {
            val vals = sel.select("option").map { it.attr("value") }
            val nm = sel.attr("name").ifEmpty { sel.id() }
            if ("CONSULTA" in vals) {
                tipoName = nm
                tipoValue = "CONSULTA"
                break
            }
            if (tipoName.isEmpty() && "M" in vals && "S" in vals) {
                tipoName = nm
                tipoValue = "M"
            }
        }
        if (tipoName.isEmpty()) {
            throw IllegalStateException("No encontré el selector de tipo de turno. Selectores: " + selectsDiag(w.doc))
        }

        val r3 = step(
            tipoName.removeSuffix("_input"), true, renderTipo,
            formFields(w.doc), w.vs, mapOf(tipoName to tipoValue)
        )
        w.vs = vsXml(r3) ?: w.vs
        w.doc = Jsoup.parse(htmlOf(r3))
        return Ctx(w, tipoName, tipoValue, readDoctors(w.doc))
    }

    /** Devuelve los nombres de todos los profesionales (hay que llamar login() antes). */
    fun listDoctors(): List<String> {
        val x = toDoctors()
        if (x.ds.items.isEmpty()) {
            throw IllegalStateException(
                "No pude leer la lista de profesionales. Selectores que vi: " + selectsDiag(x.w.doc)
            )
        }
        return x.ds.items.map { it.first }.filter { it.isNotBlank() }.distinct().sorted()
    }

    private fun slotsFor(doctor: String): List<Slot> {
        val x = toDoctors()
        val w = x.w
        val target = norm(doctor)
        val match = x.ds.items.firstOrNull { norm(it.first) == target }
            ?: x.ds.items.firstOrNull { norm(it.first).contains(target) }
            ?: throw IllegalStateException("No encontré al profesional en la lista.")

        val base2 = LinkedHashMap<String, String>()
        base2[x.tipoName] = x.tipoValue
        base2[x.ds.name] = match.second

        val r4 = step(x.ds.src, true, renderTipo, formFields(w.doc), w.vs, base2)
        w.vs = vsXml(r4) ?: w.vs
        w.doc = Jsoup.parse(htmlOf(r4))

        // Especialidad y prestación: si vienen sin elegir, tomamos la primera opción.
        val over = LinkedHashMap<String, String>(base2)
        var hayPrestacion = false
        for (sel in w.doc.select("select")) {
            val vals = sel.select("option").map { it.attr("value") }
            val nm = sel.attr("name").ifEmpty { sel.id() }
            val esPrest = vals.any { it.contains("Prestacion") }
            val esEsp = vals.any { it.contains("Especialidad") }
            if (esPrest || esEsp) {
                if (esPrest) hayPrestacion = true
                val cur = sel.select("option[selected]").firstOrNull()?.attr("value").orEmpty()
                if (cur.isEmpty()) {
                    val first = vals.firstOrNull { it.isNotEmpty() }
                    if (first != null) over[nm] = first
                }
            }
        }
        if (!hayPrestacion) {
            throw IllegalStateException("Sin prestaciones disponibles para este profesional. Selectores: " + selectsDiag(w.doc))
        }

        val btn2 = findButton(w.doc, "siguiente", "formPrincipal:j_idt158")
        val r5 = step(btn2, false, "formPrincipal popupPrestacionSinTurno", formFields(w.doc), w.vs, over)
        var vs = vsXml(r5) ?: w.vs

        val fechas = parseDates(r5)
        if (fechas.isEmpty()) return emptyList()
        val out = ArrayList<Slot>()
        out.addAll(parseTurnos(r5, headerDate(r5).replace("/", "-")))

        fun pickDate(f: String) {
            try {
                val dd = LinkedHashMap<String, String>()
                dd["javax.faces.partial.ajax"] = "true"
                dd["javax.faces.source"] = "formPrincipal:calendario-turnos"
                dd["javax.faces.partial.execute"] = "formPrincipal:calendario-turnos formPrincipal"
                dd["javax.faces.partial.render"] = "formPrincipal"
                dd["javax.faces.behavior.event"] = "dateSelect"
                dd["javax.faces.partial.event"] = "dateSelect"
                dd["formPrincipal"] = "formPrincipal"
                dd["formPrincipal:calendario-turnos_input"] = f.replace("-", "/")
                dd["formPrincipal:tablaTurnos_selection"] = ""
                dd["formPrincipal:tablaTurnos_scrollState"] = "0,0"
                dd["javax.faces.ViewState"] = vs
                val r = post(urlWiz, dd)
                vs = vsXml(r) ?: vs
                out.addAll(parseTurnos(r, f))
            } catch (e: Exception) {
                // si falla un día, seguimos con los demás
            }
        }

        for (f in fechas.drop(1).take(10)) pickDate(f)

        // Mes siguiente del calendario
        val p = fechas.first().split("-")
        if (p.size == 3) {
            val m = p[1].toIntOrNull()
            val y = p[2].toIntOrNull()
            if (m != null && y != null) {
                val nm = if (m == 12) 1 else m + 1
                val ny = if (m == 12) y + 1 else y
                try {
                    val dv = LinkedHashMap<String, String>()
                    dv["javax.faces.partial.ajax"] = "true"
                    dv["javax.faces.source"] = "formPrincipal:calendario-turnos"
                    dv["javax.faces.partial.execute"] = "formPrincipal:calendario-turnos formPrincipal"
                    dv["javax.faces.partial.render"] = "formPrincipal"
                    dv["javax.faces.behavior.event"] = "viewChange"
                    dv["javax.faces.partial.event"] = "viewChange"
                    dv["formPrincipal"] = "formPrincipal"
                    dv["formPrincipal:calendario-turnos_month"] = nm.toString()
                    dv["formPrincipal:calendario-turnos_year"] = ny.toString()
                    dv["javax.faces.ViewState"] = vs
                    val rv = post(urlWiz, dv)
                    vs = vsXml(rv) ?: vs
                    val next = parseDates(rv).filter { it.split("-").getOrNull(1)?.toIntOrNull() == nm }
                    for (f in next.take(10)) pickDate(f)
                } catch (e: Exception) {
                    // sin mes siguiente
                }
            }
        }
        return out.distinctBy { it.id }
    }

    /** Busca turnos para cada profesional elegido (hay que llamar login() antes). */
    fun fetch(doctors: List<String>): Fetch {
        val all = ArrayList<Slot>()
        val errs = ArrayList<String>()
        for (d in doctors) {
            try {
                all.addAll(slotsFor(d))
            } catch (e: Exception) {
                errs.add("$d: ${e.message}")
            }
        }
        return Fetch(all, errs)
    }
}
