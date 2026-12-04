# Release builds are shrunk and optimized by R8 (docs/android.md#构建和签名), but not renamed: the
# app is open source, and stack traces in logs stay readable without a mapping file per release.
-dontobfuscate

# Glance tells the kinds of widgets apart by their classes' names (GlanceAppWidgetManager.getGlanceIds).
# R8 would merge them into one class, and an update of one kind would then draw the other kinds' widgets
# as that kind, once the app had been stopped.
-keep class * extends androidx.glance.appwidget.GlanceAppWidget

# The native library (crates/android) throws it by its name, with a message.
-keep class cn.juniexd.nexttodo.UserError { <init>(java.lang.String); }
