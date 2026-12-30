package com.islablanco.turnos

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject

/** Todo se guarda cifrado en el celular (EncryptedSharedPreferences). */
class Store(context: Context) {
    private val prefs: SharedPreferences

    init {
        val app = context.applicationContext
        val key = MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        prefs = EncryptedSharedPreferences.create(
            app,
            "turnos_secure",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private fun str(k: String, d: String = ""): String = prefs.getString(k, d) ?: d
    private fun put(k: String, v: String) { prefs.edit().putString(k, v).apply() }
    private fun bool(k: String, d: Boolean = false): Boolean = prefs.getBoolean(k, d)
    private fun putBool(k: String, v: Boolean) { prefs.edit().putBoolean(k, v).apply() }
    private fun list(k: String): List<String> = try {
        val a = JSONArray(str(k, "[]"))
        List(a.length()) { a.getString(it) }
    } catch (e: Exception) {
        emptyList()
    }
    private fun putList(k: String, v: Collection<String>) { put(k, JSONArray(v).toString()) }

    // ---- General ----
    var monitoring: Boolean
        get() = bool("monitoring")
        set(v) = putBool("monitoring", v)
    var lastLog: String
        get() = str("last_log", "Todavía no se hizo ninguna búsqueda.")
        set(v) = put("last_log", v)

    fun resetSeen() {
        putList("seen_cemic", emptyList())
        putList("seen_sm", emptyList())
    }

    // ---- CEMIC ----
    var cemicEnabled: Boolean
        get() = bool("cemic_enabled")
        set(v) = putBool("cemic_enabled", v)
    var cemicUser: String
        get() = str("cemic_user")
        set(v) = put("cemic_user", v)
    var cemicPass: String
        get() = str("cemic_pass")
        set(v) = put("cemic_pass", v)
    var cemicDoctorList: List<String>
        get() = list("cemic_doctor_list")
        set(v) = putList("cemic_doctor_list", v)
    var cemicDoctors: List<String>
        get() = list("cemic_doctors")
        set(v) = putList("cemic_doctors", v)
    var seenCemic: Set<String>
        get() = list("seen_cemic").toSet()
        set(v) = putList("seen_cemic", v)
    var errCemic: String
        get() = str("err_cemic")
        set(v) = put("err_cemic", v)

    // ---- Swiss Medical ----
    var smEnabled: Boolean
        get() = bool("sm_enabled")
        set(v) = putBool("sm_enabled", v)
    var smTipoDoc: String
        get() = str("sm_tipodoc", "DU")
        set(v) = put("sm_tipodoc", v)
    var smDoc: String
        get() = str("sm_doc")
        set(v) = put("sm_doc", v)
    var smPass: String
        get() = str("sm_pass")
        set(v) = put("sm_pass", v)
    var smContrato: String
        get() = str("sm_contrato")
        set(v) = put("sm_contrato", v)
    var smInte: String
        get() = str("sm_inte")
        set(v) = put("sm_inte", v)
    var smPrestacion: String
        get() = str("sm_prestacion")
        set(v) = put("sm_prestacion", v)
    var smModalidad: String
        get() = str("sm_modalidad", "3")
        set(v) = put("sm_modalidad", v)
    var smCentros: String
        get() = str("sm_centros")
        set(v) = put("sm_centros", v)
    var smDays: String
        get() = str("sm_days", "30")
        set(v) = put("sm_days", v)
    var smFilter: String
        get() = str("sm_filter")
        set(v) = put("sm_filter", v)
    var smApiKey: String
        get() = str("sm_apikey", "3aac1ef4b691c7cdc1de")
        set(v) = put("sm_apikey", v)
    var seenSm: Set<String>
        get() = list("seen_sm").toSet()
        set(v) = putList("seen_sm", v)
    var errSm: String
        get() = str("err_sm")
        set(v) = put("err_sm", v)

    var smPlan: String
        get() = str("sm_plan")
        set(v) = put("sm_plan", v)

    var swissSearches: List<SwissSearch>
        get() = try {
            val a = JSONArray(str("sm_searches", "[]"))
            List(a.length()) {
                val o = a.getJSONObject(it)
                SwissSearch(o.getString("label"), o.getString("prestadorId"), o.getString("prestacionId"), o.getString("centros"))
            }
        } catch (e: Exception) {
            emptyList()
        }
        set(v) {
            val a = JSONArray()
            for (x in v) {
                a.put(
                    JSONObject().put("label", x.label).put("prestadorId", x.prestadorId)
                        .put("prestacionId", x.prestacionId).put("centros", x.centros)
                )
            }
            put("sm_searches", a.toString())
        }

    fun swissConfig() = SwissConfig(
        tipoDoc = smTipoDoc.trim(),
        documento = smDoc.trim(),
        password = smPass,
        contrato = smContrato.trim(),
        inte = smInte.trim(),
        plan = smPlan.trim(),
        modalidad = smModalidad.trim(),
        days = (smDays.trim().toIntOrNull() ?: 30).coerceIn(1, 31),
        apiKey = smApiKey.trim(),
    )
}
