# Android TV 壳

一个 Activity（约 550 行 Java）把网页界面装进电视/盒子，并补上它缺的两样：
**原生硬解** 和 **遥控器输入**。

原理与取舍见 [../docs/07-tv.md](../docs/07-tv.md)。

## 结构

```
app/src/main/
  java/com/example/iptv/MainActivity.java   全部逻辑：双层视图、JS 桥、按键、方向
  assets/tvnav.js                           注入页面的遥控器/触屏操作层
  res/values/strings.xml                    app 名称
  res/values/themes.xml                     无标题全屏主题
  res/drawable-nodpi/ic_launcher.png        图标
  res/drawable-nodpi/banner.png             Android TV 首页横幅
```

## 构建

需要 JDK 17 + Android SDK（compileSdk 34）。

```bash
# 指定 SDK 位置（不要提交这个文件）
echo "sdk.dir=D:/Android/sdk" > local.properties

# 用本地 Gradle 8.5+（工程里没有带 wrapper）
gradle :app:assembleRelease

# 或者先生成 wrapper，之后统一用 ./gradlew
gradle wrapper --gradle-version 8.7
./gradlew :app:assembleRelease

# 产物 app/build/outputs/apk/release/app-release.apk
```

`release` 用的是 debug 签名，方便直接侧载安装（不用于上架）。

## 安装

```bash
adb connect <电视或盒子IP>:5555
adb install -r app/build/outputs/apk/release/app-release.apk
```

或拷到 U 盘，用电视的文件管理器安装（需允许「未知来源」）。

## 改首页地址

两种方式，不用改代码也可以：

```bash
# 1) 改常量（重新打包）
MainActivity.DEFAULT_HOME

# 2) 用 Intent 传（临时测试，无需重打包）
adb shell am start -n com.example.iptv/.MainActivity -e home "http://192.168.1.1:8080/"
```

## 注意

- `assets/tvnav.js` 和 `../web/tvnav.js` 是**同一个文件的两份拷贝**（一份随 APK，
  一份由 nginx 发给浏览器）。改完记得同步，否则两边操作逻辑会不一致。
- 页面里通过 UA 里的 `IPTVApp` 判断「是否在壳里」，改 UA 时两边要对齐。
- 调试：`WebView.setWebContentsDebuggingEnabled(true)` 已开，
  用 `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>` 后可在 Chrome 里调试。
