package com.islablanco.turnos

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

object Notifier {
    private const val CH = "turnos"

    fun ensureChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            val ch = NotificationChannel(CH, "Turnos", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "Avisos de turnos nuevos"
            ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
    }

    @SuppressLint("MissingPermission")
    fun show(ctx: Context, id: Int, title: String, text: String) {
        ensureChannel(ctx)
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) return
        val pi = PendingIntent.getActivity(
            ctx, 0, Intent(ctx, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val n = NotificationCompat.Builder(ctx, CH)
            .setSmallIcon(android.R.drawable.ic_menu_my_calendar)
            .setContentTitle(title)
            .setContentText(text.lines().first())
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()
        NotificationManagerCompat.from(ctx).notify(id, n)
    }
}

object Checker {
    /** Corre todas las búsquedas activas, avisa los turnos nuevos y devuelve un resumen. */
    suspend fun runAll(ctx: Context): String = withContext(Dispatchers.IO) {
        val s = Store(ctx)
        val log = StringBuilder()
        val stamp = SimpleDateFormat("dd/MM HH:mm", Locale("es", "AR")).format(Date())
        log.append("Última búsqueda: $stamp\n")
        var ran = false

        if (s.cemicEnabled && s.cemicUser.isNotBlank() && s.cemicDoctors.isNotEmpty()) {
            ran = true
            try {
                val client = CemicClient(s.cemicUser, s.cemicPass)
                client.login()
                val res = client.fetch(s.cemicDoctors)
                process(ctx, "CEMIC", 1001, res.slots, res.errors, s.seenCemic, { s.seenCemic = it }, log)
                s.errCemic = ""
            } catch (e: Exception) {
                fail(ctx, "CEMIC", 1901, e, s.errCemic, { s.errCemic = it }, log)
            }
        }

        if (s.smEnabled && s.smDoc.isNotBlank() && s.smPass.isNotBlank() && s.swissSearches.isNotEmpty()) {
            ran = true
            try {
                val res = SwissClient(s.swissConfig()).fetch(s.swissSearches)
                process(ctx, "Swiss Medical", 1002, res.slots, res.errors, s.seenSm, { s.seenSm = it }, log)
                s.errSm = ""
            } catch (e: Exception) {
                fail(ctx, "Swiss Medical", 1902, e, s.errSm, { s.errSm = it }, log)
            }
        }

        if (!ran) log.append("Nada para buscar: activá y configurá CEMIC y/o Swiss Medical.\n")
        val out = log.toString()
        s.lastLog = out
        out
    }

    private fun process(
        ctx: Context,
        name: String,
        notifId: Int,
        slots: List<Slot>,
        errors: List<String>,
        seen: Set<String>,
        saveSeen: (Set<String>) -> Unit,
        log: StringBuilder,
    ) {
        val fresh = slots.filter { it.id !in seen }
        val current = slots.map { it.id }.toSet()
        // Si hubo errores parciales, no "olvidamos" lo visto para no repetir avisos.
        saveSeen(if (errors.isEmpty()) current else seen + current)
        log.append("$name: ${slots.size} turnos disponibles, ${fresh.size} nuevos.\n")
        for (e in errors.take(3)) log.append("  ⚠ $e\n")
        if (fresh.isNotEmpty()) {
            val more = if (fresh.size > 8) "\n…y ${fresh.size - 8} más" else ""
            Notifier.show(
                ctx, notifId,
                "$name: ${fresh.size} turno(s) nuevo(s)",
                fresh.take(8).joinToString("\n") { it.line() } + more
            )
        }
    }

    private fun fail(
        ctx: Context,
        name: String,
        notifId: Int,
        e: Exception,
        lastErr: String,
        saveErr: (String) -> Unit,
        log: StringBuilder,
    ) {
        val msg = e.message ?: e.javaClass.simpleName
        log.append("$name: error — $msg\n")
        if (msg != lastErr) { // avisa el error una sola vez, no cada 15 min
            Notifier.show(ctx, notifId, "Error en $name", msg)
            saveErr(msg)
        }
    }
}

class CheckWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        Checker.runAll(applicationContext)
        return Result.success()
    }
}

object Scheduler {
    private const val NAME = "turnos_check"

    fun schedule(ctx: Context) {
        val req = PeriodicWorkRequestBuilder<CheckWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, req)
    }

    fun cancel(ctx: Context) {
        WorkManager.getInstance(ctx).cancelUniqueWork(NAME)
    }
}
