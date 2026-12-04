package cn.juniexd.nexttodo

import android.content.Context
import android.util.Log
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** The kind of failure `e` is, for the page: `offline`, a network out of reach; `unavailable`, an
 * update not to be had for now; else none. */
fun kind(e: Exception): String? = when (e) {
    is UnknownHostException, is ConnectException, is NoRouteToHostException, is SocketTimeoutException, is SSLException -> "offline"
    is Unavailable -> "unavailable"
    else -> null
}

/** A failure in words for the user, which say it all: this app's, or the native library's
 * (`crates/android`). */
open class UserError(message: String) : Exception(message)

/** What to tell the user of `e`, which made `what` fail, as docs/ui.md#文案 has it, in the language
 * `speaking` speaks: that `what` failed, and why in words for them. The server's reason follows; a
 * `UserError` says it all. The system's words go to the log, where they help: to the user they mean
 * little. */
fun forUser(speaking: Context, what: String, e: Exception): String {
    Log.w(NextTodoApp.TAG, "told the user of a failure", e)
    return when {
        kind(e) == "offline" -> speaking.getString(R.string.failed_offline, what)
        kind(e) == "unavailable" -> speaking.getString(R.string.failed_unavailable, what)
        e is HttpError -> speaking.getString(R.string.failed_because, what, e.message)
        e is UserError -> e.message!!
        else -> speaking.getString(R.string.failed_retry, what)
    }
}
