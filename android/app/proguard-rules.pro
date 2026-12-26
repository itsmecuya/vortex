-keep class com.caoccao.javet.** { *; }
-dontwarn com.caoccao.javet.**

# Preserve WebView <-> Kotlin native bridge methods invoked via reflection
-keepattributes JavascriptInterface
-keepclassmembers class wa.agent.cuya.MainActivity$RestrictedNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

