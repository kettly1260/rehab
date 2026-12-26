package io.github.zepplife.exporter.xposed

object ModuleStatus {
    /**
     * Replaced to return true at runtime by HookEntry when LSPosed loads this module
     * into its own settings/launcher process.
     */
    fun isModuleActive(): Boolean = false
}
