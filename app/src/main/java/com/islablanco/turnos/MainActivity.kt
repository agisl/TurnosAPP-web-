package com.islablanco.turnos

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Notifier.ensureChannel(this)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) { App() }
            }
        }
    }
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val store = remember { Store(ctx) }
    var tab by remember { mutableIntStateOf(0) }
    val titles = listOf("Inicio", "CEMIC", "Swiss Medical")
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TabRow(selectedTabIndex = tab) {
            titles.forEachIndexed { i, t ->
                Tab(selected = tab == i, onClick = { tab = i }, text = { Text(t) })
            }
        }
        when (tab) {
            0 -> HomeTab(store)
            1 -> CemicTab(store)
            else -> SwissTab(store)
        }
    }
}

@Composable
fun Field(label: String, value: String, onChange: (String) -> Unit, secret: Boolean = false) {
    var visible by remember { mutableStateOf(false) }
    if (secret) {
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            label = { Text(label) },
            singleLine = true,
            visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrect = false),
            trailingIcon = {
                TextButton(onClick = { visible = !visible }) { Text(if (visible) "🙈" else "👁") }
            },
            modifier = Modifier.fillMaxWidth()
        )
    } else {
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            label = { Text(label) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(autoCorrect = false),
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
fun HomeTab(store: Store) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var on by remember { mutableStateOf(store.monitoring) }
    var log by remember { mutableStateOf(store.lastLog) }
    var busy by remember { mutableStateOf(false) }
    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }

    Column(
        Modifier.padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Buscar turnos en segundo plano (cada ~15 min)", Modifier.weight(1f))
            Switch(checked = on, onCheckedChange = {
                on = it
                store.monitoring = it
                if (it) Scheduler.schedule(ctx) else Scheduler.cancel(ctx)
            })
        }
        Button(
            enabled = !busy,
            modifier = Modifier.fillMaxWidth(),
            onClick = {
                scope.launch {
                    busy = true
                    log = "Buscando..."
                    log = Checker.runAll(ctx)
                    busy = false
                }
            }
        ) { Text("Buscar ahora") }

        OutlinedButton(
            modifier = Modifier.fillMaxWidth(),
            onClick = {
                if (Build.VERSION.SDK_INT >= 33) permLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        ) { Text("Permitir notificaciones") }

        OutlinedButton(
            modifier = Modifier.fillMaxWidth(),
            onClick = { ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        ) { Text("Quitar restricción de batería (recomendado)") }

        OutlinedButton(
            modifier = Modifier.fillMaxWidth(),
            onClick = {
                store.resetSeen()
                log = "Listo: la próxima búsqueda va a avisar todos los turnos disponibles como nuevos."
            }
        ) { Text("Reiniciar turnos ya avisados") }

        Text(log)
    }
}

@Composable
fun CemicTab(store: Store) {
    val scope = rememberCoroutineScope()
    var enabled by remember { mutableStateOf(store.cemicEnabled) }
    var user by remember { mutableStateOf(store.cemicUser) }
    var pass by remember { mutableStateOf(store.cemicPass) }
    var all by remember { mutableStateOf(store.cemicDoctorList) }
    var selected by remember { mutableStateOf(store.cemicDoctors.toSet()) }
    var q by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    fun toggle(n: String) {
        selected = if (n in selected) selected - n else selected + n
        store.cemicDoctors = selected.toList()
    }

    val filtered = if (q.isBlank()) all else all.filter { norm(it).contains(norm(q)) }

    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Buscar en CEMIC", Modifier.weight(1f))
                    Switch(checked = enabled, onCheckedChange = {
                        enabled = it
                        store.cemicEnabled = it
                    })
                }
                Field("Usuario", user, { user = it; store.cemicUser = it.trim() })
                Field("Contraseña", pass, { pass = it; store.cemicPass = it }, secret = true)
                Button(
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        scope.launch {
                            busy = true
                            store.cemicUser = user.trim()
                            store.cemicPass = pass
                            val client = CemicClient(user.trim(), pass)

                            status = "Paso 1 de 2: validando usuario y contraseña..."
                            val loginErr = withContext(Dispatchers.IO) {
                                try {
                                    client.login()
                                    null
                                } catch (e: Exception) {
                                    e.message ?: e.javaClass.simpleName
                                }
                            }
                            if (loginErr != null) {
                                status = "✗ Login incorrecto: $loginErr"
                                busy = false
                                return@launch
                            }

                            status = "✓ Login correcto.\nPaso 2 de 2: cargando profesionales..."
                            try {
                                val names = withContext(Dispatchers.IO) { client.listDoctors() }
                                store.cemicDoctorList = names
                                all = names
                                status = "✓ Login correcto.\n✓ ${names.size} profesionales. Marcá los que querés seguir."
                            } catch (e: Exception) {
                                status = "✓ Login correcto.\n✗ No pude cargar profesionales: ${e.message}"
                            }
                            busy = false
                        }
                    }
                ) { Text("Conectar y cargar profesionales") }
                if (status.isNotEmpty()) Text(status)
                Text(
                    if (selected.isEmpty()) "Seguidos: ninguno"
                    else "Seguidos (${selected.size}): " + selected.sorted().joinToString("; ")
                )
                if (all.isNotEmpty()) Field("Filtrar lista", q, { q = it })
            }
        }
        items(filtered) { name ->
            Row(
                Modifier.fillMaxWidth().clickable { toggle(name) },
                verticalAlignment = Alignment.CenterVertically
            ) {
                Checkbox(checked = name in selected, onCheckedChange = { toggle(name) })
                Text(name)
            }
        }
    }
}

@Composable
fun PickRow(text: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.fillMaxWidth()) { Text(text) }
}

@Composable
fun SwissTab(store: Store) {
    val scope = rememberCoroutineScope()
    var enabled by remember { mutableStateOf(store.smEnabled) }
    var doc by remember { mutableStateOf(store.smDoc) }
    var pass by remember { mutableStateOf(store.smPass) }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    var q by remember { mutableStateOf("") }
    var prestadores by remember { mutableStateOf<List<SwissClient.Prestador>>(emptyList()) }
    var selP by remember { mutableStateOf<SwissClient.Prestador?>(null) }
    var selEsp by remember { mutableStateOf<Pair<String, String>?>(null) }
    var practicas by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var selPr by remember { mutableStateOf<Pair<String, String>?>(null) }
    var centrosAll by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var selCentros by remember { mutableStateOf<Set<String>>(emptySet()) }
    var searches by remember { mutableStateOf(store.swissSearches) }

    var advanced by remember { mutableStateOf(false) }
    var contrato by remember { mutableStateOf(store.smContrato) }
    var inte by remember { mutableStateOf(store.smInte) }
    var plan by remember { mutableStateOf(store.smPlan) }
    var days by remember { mutableStateOf(store.smDays) }
    var manualPrest by remember { mutableStateOf(store.smPrestacion) }
    var manualCentros by remember { mutableStateOf(store.smCentros) }
    var manualName by remember { mutableStateOf("") }

    fun saveAll() {
        store.smDoc = doc.trim()
        store.smPass = pass
        store.smContrato = contrato.trim()
        store.smInte = inte.trim()
        store.smPlan = plan.trim()
        store.smDays = days
        store.smPrestacion = manualPrest.trim()
        store.smCentros = manualCentros.trim()
    }

    fun op(label: String, block: suspend () -> Unit) {
        scope.launch {
            busy = true
            status = label
            try {
                saveAll()
                block()
            } catch (e: Exception) {
                status = "✗ ${e.message}"
            }
            busy = false
        }
    }

    fun client() = SwissClient(store.swissConfig())

    fun pickPractica(pr: Pair<String, String>) {
        selPr = pr
        op("Cargando sedes...") {
            val l = withContext(Dispatchers.IO) { client().centros(pr.first) }
            centrosAll = l
            selCentros = emptySet()
            status = if (l.isEmpty()) "No hay sedes para esa práctica. Podés guardar igual." else
                "Marcá las sedes que te sirven (si no marcás ninguna, busca en todas)."
        }
    }

    fun pickEsp(p: SwissClient.Prestador, e: Pair<String, String>) {
        selEsp = e
        op("Cargando prácticas...") {
            val l = withContext(Dispatchers.IO) { client().practicas(p.id, e.first) }
            practicas = l
            status = if (l.isEmpty()) "Sin prácticas para esa especialidad." else "Elegí la práctica:"
        }
    }

    fun pickPrestador(p: SwissClient.Prestador) {
        selP = p
        selEsp = null
        practicas = emptyList()
        selPr = null
        centrosAll = emptyList()
        selCentros = emptySet()
        if (p.especialidades.size == 1) pickEsp(p, p.especialidades[0])
        else if (p.especialidades.isEmpty()) status = "Ese prestador no tiene especialidades cargadas."
        else status = "Elegí la especialidad:"
    }

    fun resetFlow() {
        selP = null; selEsp = null; selPr = null
        practicas = emptyList(); centrosAll = emptyList(); selCentros = emptySet()
        prestadores = emptyList()
    }

    fun addSearch(s: SwissSearch) {
        searches = searches + s
        store.swissSearches = searches
    }

    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Buscar en Swiss Medical", Modifier.weight(1f))
                    Switch(checked = enabled, onCheckedChange = { enabled = it; store.smEnabled = it })
                }
                Field("Documento", doc, { doc = it })
                Field("Contraseña", pass, { pass = it }, secret = true)
                Button(
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        op("Validando usuario y contraseña...") {
                            val info = withContext(Dispatchers.IO) { client().connect() }
                            status = "✓ Login correcto. $info"
                        }
                    }
                ) { Text("Conectar") }
                if (status.isNotEmpty()) Text(status)
            }
        }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Agregar búsqueda por médico")
                Field("Nombre o apellido del médico/prestador", q, { q = it })
                Button(
                    enabled = !busy && q.trim().length >= 2,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        resetFlow()
                        op("Buscando \"${q.trim()}\"...") {
                            val r = withContext(Dispatchers.IO) { client().searchPrestadores(q.trim()) }
                            prestadores = r
                            status = if (r.isEmpty()) "Sin resultados para \"${q.trim()}\"." else "${r.size} resultado(s). Elegí uno:"
                        }
                    }
                ) { Text("Buscar") }
            }
        }

        val p = selP
        if (p == null) {
            items(prestadores) { x ->
                PickRow(if (x.tipo.isBlank()) x.nombre else "${x.nombre} (${x.tipo})") { pickPrestador(x) }
            }
        } else {
            item { Text("Elegido: ${p.nombre}") }
            if (selEsp == null) {
                items(p.especialidades) { e -> PickRow(e.second) { pickEsp(p, e) } }
            } else {
                item { Text("Especialidad: ${selEsp?.second}") }
                if (selPr == null) {
                    items(practicas) { pr -> PickRow(pr.second) { pickPractica(pr) } }
                } else {
                    item { Text("Práctica: ${selPr?.second}") }
                    items(centrosAll) { c ->
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                selCentros = if (c.first in selCentros) selCentros - c.first else selCentros + c.first
                            },
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Checkbox(
                                checked = c.first in selCentros,
                                onCheckedChange = {
                                    selCentros = if (c.first in selCentros) selCentros - c.first else selCentros + c.first
                                }
                            )
                            Text(c.second)
                        }
                    }
                    item {
                        Button(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                val pr = selPr
                                if (pr != null) {
                                    val sedes = if (selCentros.isEmpty()) "todas las sedes"
                                    else centrosAll.filter { it.first in selCentros }.joinToString(", ") { it.second }
                                    addSearch(
                                        SwissSearch(
                                            label = "${p.nombre} — ${pr.second} — $sedes",
                                            prestadorId = p.id,
                                            prestacionId = pr.first,
                                            centros = selCentros.joinToString(",")
                                        )
                                    )
                                    resetFlow()
                                    status = "✓ Búsqueda guardada."
                                }
                            }
                        ) { Text("Guardar búsqueda") }
                    }
                }
            }
            item { OutlinedButton(onClick = { resetFlow() }) { Text("Cancelar") } }
        }

        item { Text("Búsquedas guardadas (${searches.size})") }
        items(searches) { s ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s.label, Modifier.weight(1f))
                OutlinedButton(onClick = {
                    searches = searches.filter { it != s }
                    store.swissSearches = searches
                }) { Text("Quitar") }
            }
        }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    modifier = Modifier.fillMaxWidth(),
                    onClick = { advanced = !advanced }
                ) { Text(if (advanced) "Ocultar avanzado" else "Mostrar avanzado") }
                if (advanced) {
                    Text("Datos del afiliado (vacío = automático):")
                    Field("Contrato de afiliado", contrato, { contrato = it })
                    Field("Integrante (inte)", inte, { inte = it })
                    Field("Plan (ej. SMG20)", plan, { plan = it })
                    Field("Días a mirar (1-31)", days, { days = it.filter { ch -> ch.isDigit() } })
                    Text("Búsqueda manual por IDs (sin médico):")
                    Field("Nombre para reconocerla", manualName, { manualName = it })
                    Field("ID prestación", manualPrest, { manualPrest = it })
                    Field("IDs de centros (coma)", manualCentros, { manualCentros = it })
                    Button(
                        modifier = Modifier.fillMaxWidth(),
                        enabled = manualPrest.isNotBlank(),
                        onClick = {
                            saveAll()
                            addSearch(
                                SwissSearch(
                                    label = manualName.ifBlank { "Prestación ${manualPrest.trim()}" },
                                    prestadorId = "",
                                    prestacionId = manualPrest.trim(),
                                    centros = manualCentros.trim()
                                )
                            )
                            status = "✓ Búsqueda manual guardada."
                        }
                    ) { Text("Agregar búsqueda manual") }
                }
            }
        }
    }
}
