# The UniFFI-generated bindings call into Rust through JNA, which uses
# reflection. Keep both when minifying release builds.
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class dev.localgallery.core.** { *; }
-dontwarn java.awt.**
