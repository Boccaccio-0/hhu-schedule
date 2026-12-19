# Android 壳工程

这个目录只是把 `web/` 里的网页版课表包成一个安装包（WebView 壳），页面逻辑完全复用网页版。

构建由 `.github/workflows/android.yml` 在 GitHub Actions 上完成，本地不需要装 Android SDK：

1. 先把 `web/` 的内容复制到 `app/src/main/assets/www/`（CI 会自动做这一步，本地构建时也需手动复制）；
2. 在 `android/` 目录执行 `gradle assembleRelease`；
3. 产物在 `app/build/outputs/apk/release/app-release.apk`。

首次解锁可使用 APK 内的加密课表。手动和后台同步会访问 GitHub Pages，失败时改读同一仓库的原始文件，每个地址最多等 6 秒。联网失败时保留本机课表和最后一次成功检查的时间。
