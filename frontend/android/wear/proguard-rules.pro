# R8 rules for the watch app's release build. Libraries ship consumer rules of their own, and classes named in
# AndroidManifest.xml are kept by AGP without a rule here.

# Readable stack traces from release crashes (the mapping file in the build output de-obfuscates them).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
