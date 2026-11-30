plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.dukaandost.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.dukaandost.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "2.0.0"

        // Shared backend server URL (uses same SQL database & JWT accounts as web app)
        buildConfigField("String", "DUKAAN_SERVER_URL", "\"http://10.0.2.2:8000\"")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Official ML Kit GenAI Prompt API (backed by Android AICore Gemini Nano — no API key needed)
    implementation("com.google.mlkit:genai-prompt:1.0.0-alpha1")
}
