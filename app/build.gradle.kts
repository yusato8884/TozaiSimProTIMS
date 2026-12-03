plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "jp.pipocorp.tims"
    compileSdk = 34

    defaultConfig {
        applicationId = "jp.pipocorp.tims"
        minSdk = 21
        // サイドロード前提。Android 9 (チャレパNEXT / Fire HD) で確実に動くよう 28 に固定
        targetSdk = 28
        versionCode = 7
        versionName = "1.5.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // 自分で入れる用途なので debug 鍵で署名 (そのままインストール可能)
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
    // assets/web の woff2 などを圧縮しない
    androidResources {
        noCompress += listOf("woff2", "js", "css", "html")
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
