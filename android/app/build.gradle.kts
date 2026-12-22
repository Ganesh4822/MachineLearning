plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// Rust core locations (used by the android block and the tasks below).
val rustAbis = listOf("arm64-v8a", "x86_64")
val rustDir: File = rootDir.resolve("../rust").canonicalFile
val jniLibsDir: File = projectDir.resolve("src/main/jniLibs")
val uniffiOutDir: File = layout.buildDirectory.dir("generated/uniffi/kotlin").get().asFile

// Android Studio may not see your shell's PATH (macOS especially), so prefer
// rustup's default install location.
val cargo: String = listOf(".cargo/bin/cargo", ".cargo/bin/cargo.exe")
    .map { File(System.getProperty("user.home"), it) }
    .firstOrNull { it.exists() }?.absolutePath ?: "cargo"

android {
    namespace = "dev.localgallery"
    // AndroidX now needs the 37.x minor SDK releases (Android 17 QPR).
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    ndkVersion = "29.0.14206865"

    defaultConfig {
        applicationId = "dev.localgallery"
        minSdk = 30 // Android 11: system trash, favourites and scoped storage APIs
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        ndk { abiFilters += rustAbis }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // For installing on your own phone: sign release builds with the
            // debug key. Use a real key before giving the app to anyone.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { compose = true }

    sourceSets {
        getByName("main") { kotlin.directories.add(uniffiOutDir.path) }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.core)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)

    implementation(libs.media3.exoplayer)
    implementation(libs.media3.ui)
    implementation(libs.coil.compose)
    implementation(libs.telephoto.zoomable.image.coil3)

    // JNA loads the Rust library for the UniFFI bindings. The AAR variant
    // carries JNA's own native parts for Android.
    implementation(libs.jna) { artifact { type = "aar" } }

    // Unit tests run the Rust core on the computer through the same bindings.
    testImplementation(libs.junit)
    testImplementation(libs.jna)
}

// ---------------------------------------------------------------------------
// Rust core: cross-compile with cargo-ndk, then generate Kotlin bindings.
// Needs: rustup targets aarch64-linux-android + x86_64-linux-android, and
// `cargo install cargo-ndk`. The NDK comes from the SDK (ndkVersion above).
// ---------------------------------------------------------------------------

val ndkDir = androidComponents.sdkComponents.ndkDirectory

val cargoBuild = tasks.register<Exec>("cargoBuild") {
    group = "rust"
    description = "Cross-compiles the Rust core for Android with cargo-ndk."
    workingDir(rustDir)
    inputs.files(
        fileTree(rustDir) {
            include("Cargo.toml", "Cargo.lock", "crates/**")
            exclude("**/target/**")
        },
    )
    outputs.dir(jniLibsDir)
    val ndk = ndkDir
    doFirst { environment("ANDROID_NDK_HOME", ndk.get().asFile.absolutePath) }
    commandLine(
        buildList {
            addAll(listOf(cargo, "ndk"))
            rustAbis.forEach { addAll(listOf("-t", it)) }
            addAll(listOf("-P", "30", "-o", jniLibsDir.absolutePath))
            addAll(listOf("build", "--release", "-p", "gallery-ffi", "--lib"))
        },
    )
}

val uniffiBindings = tasks.register<Exec>("uniffiBindings") {
    group = "rust"
    description = "Generates the Kotlin bindings for the Rust core with UniFFI."
    dependsOn(cargoBuild)
    workingDir(rustDir)
    val lib = jniLibsDir.resolve("arm64-v8a/libgallery_ffi.so")
    val out = uniffiOutDir
    inputs.file(lib)
    outputs.dir(out)
    doFirst { out.deleteRecursively() }
    commandLine(
        cargo, "run", "-q", "-p", "uniffi-bindgen", "--",
        "generate", "--library", lib.absolutePath,
        "--language", "kotlin", "--no-format", "--out-dir", out.absolutePath,
    )
}

tasks.named("preBuild") { dependsOn(uniffiBindings) }

// For unit tests: build the Rust core for this computer and let JNA find it.
val cargoHostBuild = tasks.register<Exec>("cargoHostBuild") {
    group = "rust"
    description = "Builds the Rust core for the development machine (unit tests)."
    workingDir(rustDir)
    commandLine(cargo, "build", "-p", "gallery-ffi", "--lib")
}

tasks.withType<Test>().configureEach {
    dependsOn(cargoHostBuild)
    systemProperty("jna.library.path", rustDir.resolve("target/debug").absolutePath)
}
