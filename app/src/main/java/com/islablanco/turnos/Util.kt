package com.islablanco.turnos

import java.text.Normalizer

data class Slot(
    val id: String,
    val fecha: String,
    val hora: String,
    val who: String,
    val sede: String,
) {
    fun line(): String {
        val extra = listOf(who, sede).filter { it.isNotBlank() }.joinToString(" · ")
        return "$fecha $hora — $extra"
    }
}

fun norm(s: String): String =
    Normalizer.normalize(s, Normalizer.Form.NFD)
        .replace(Regex("\\p{Mn}+"), "")
        .lowercase()
        .replace(Regex("\\s+"), " ")
        .trim()

/** Búsqueda guardada de Swiss Medical (todo con nombre legible en `label`). */
data class SwissSearch(
    val label: String,
    val prestadorId: String,   // vacío = cualquier profesional
    val prestacionId: String,
    val centros: String,       // IDs separados por coma; vacío = todas las sedes
)
