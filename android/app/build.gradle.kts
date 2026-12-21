import com.android.build.api.dsl.ApplicationProductFlavor
import java.util.Properties

plugins {
    id("com.android.application")
}

fun properties(file: File) = Properties().apply { if (file.exists()) file.inputStream().use { load(it) } }

val version = properties(rootProject.file("version.properties"))

/** The upload key's settings, kept outside the repository. Without them, as in CI, a release is built unsigned. */
val signing = properties(
    File(System.getenv("FOLIO_ANDROID_SIGNING") ?: "${System.getProperty("user.home")}/.config/folio-android/keystore.properties"),
)

/** The MIME types in the web manifest's share_target. tests/repo/android.test.ts keeps the two lists the same. */
val shareTypes = listOf(
    "application/epub+zip",
    "application/pdf",
    "text/markdown",
    "application/zip",
    "text/plain",
    "text/html",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/x-fictionbook+xml",
    "application/x-mobipocket-ebook",
    "application/vnd.amazon.ebook",
)

/** Points a flavour at one Folio site. The site must name the app in its /.well-known/assetlinks.json. */
fun ApplicationProductFlavor.site(host: String, label: String) {
    fun json(text: String) = text.replace("\"", "\\\"")
    val accept = shareTypes.joinToString(",") { "\"$it\"" }
    manifestPlaceholders["siteHost"] = host
    resValue("string", "app_name", label)
    resValue(
        "string",
        "asset_statements",
        json("""[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"web","site":"https://$host"}}]"""),
    )
    resValue(
        "string",
        "share_target",
        json("""{"action":"https://$host/share","method":"POST","enctype":"multipart/form-data","params":{"title":"title","text":"text","url":"url","files":[{"name":"files","accept":[$accept]}]}}"""),
    )
}

android {
    namespace = "app.agenticlibrary"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.agenticlibrary"
        minSdk = 26
        targetSdk = 36
        versionCode = version.getProperty("versionCode").toInt()
        versionName = version.getProperty("versionName")
    }

    buildFeatures {
        resValues = true
    }

    flavorDimensions += "site"
    productFlavors {
        create("prod") {
            dimension = "site"
            site("agenticlibrary.app", "Folio")
        }
        create("dev") {
            dimension = "site"
            applicationIdSuffix = ".dev"
            site("dev.agenticlibrary.app", "Folio Dev")
        }
    }

    signingConfigs {
        if (signing.containsKey("storeFile")) {
            create("upload") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("upload")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    lint {
        warningsAsErrors = true
        /** Play asks for 36, the version the emulator tests on; newer library versions are taken on purpose, not at once. */
        disable += setOf("OldTargetApi", "GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
