package app.agenticlibrary

import androidx.browser.customtabs.CustomTabsCallback
import com.google.androidbrowserhelper.trusted.LauncherActivity

/**
 * Opens Folio full screen in the reader's browser. The library's own callback crashes the app when a page answers 404 or
 * 5xx, but Folio's "not found" page is an ordinary page, as for a book since deleted, so this one does nothing.
 */
class FolioLauncherActivity : LauncherActivity() {
    override fun getCustomTabsCallback(): CustomTabsCallback = object : CustomTabsCallback() {}
}
