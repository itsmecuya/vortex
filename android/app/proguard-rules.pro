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

# Google Tink optional compile-time annotation warnings (Tink ships its own keep rules inside AAR)
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
