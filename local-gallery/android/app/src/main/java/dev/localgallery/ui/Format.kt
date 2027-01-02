package dev.localgallery.ui

import android.content.Context
import android.text.format.Formatter
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.text.NumberFormat
import java.time.format.DateTimeFormatter
import java.util.Locale

fun formatBytes(context: Context, bytes: Long): String = Formatter.formatShortFileSize(context, bytes)

fun formatDay(date: LocalDate, today: LocalDate = LocalDate.now()): String = when (date) {
    today -> "Today"
    today.minusDays(1) -> "Yesterday"
    else -> {
        val pattern = if (date.year == today.year) "EEE, d MMM" else "EEE, d MMM yyyy"
        date.format(DateTimeFormatter.ofPattern(pattern, Locale.getDefault()))
    }
}

fun formatDateTime(epochMs: Long): String =
    Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault())
        .format(DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm", Locale.getDefault()))

fun formatDuration(ms: Long): String {
    val total = ms / 1000
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

/** 4391 -> "4,391" (or the local style, e.g. "4.391"). */
fun formatCount(n: Long): String = NumberFormat.getIntegerInstance().format(n)

fun formatCount(n: ULong): String = formatCount(n.toLong())

fun formatCount(n: Int): String = formatCount(n.toLong())
