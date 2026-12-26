plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "wa.agent.cuya"
    compileSdk = 36

    defaultConfig {
        applicationId = "wa.agent.cuya"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
        val keystorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
        val keyAliasEnv = System.getenv("ANDROID_KEY_ALIAS")
        val keyPasswordEnv = System.getenv("ANDROID_KEY_PASSWORD")
        if (!keystorePath.isNullOrBlank() && !keystorePassword.isNullOrBlank() && !keyAliasEnv.isNullOrBlank() && !keyPasswordEnv.isNullOrBlank()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = keystorePassword
                keyAlias = keyAliasEnv
                keyPassword = keyPasswordEnv
            }
        }
    }

    buildTypes {
        debug {
            // Single WA AGENT identity (wa.agent.cuya) across Debug and Release to avoid
            // duplicate launcher icons, isolated app data, and localhost:4822 port collisions.
            // Trade-off: switching between debug-signed and release-signed builds requires
            // uninstalling the previous APK first (INSTALL_FAILED_UPDATE_INCOMPATIBLE).
            isDebuggable = true
        }
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            val rel = signingConfigs.findByName("release")
            if (rel != null) {
                signingConfig = rel
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            // 16 KB page alignment support for Android 15/16
            useLegacyPackaging = false
        }
        resources {
            excludes += listOf("META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Embedded Node.js runtime via Javet Node Android (4.1.4 publishes .aar on Maven Central and adds 16 KB alignment)
    implementation("com.caoccao.javet:javet-node-android:4.1.4")

    // Official pure-Java Ed25519 verification on Android API 26–36 (Apache-2.0, zero native .so / 16 KB safe)
    implementation("com.google.crypto.tink:tink-android:1.24.0")
}
