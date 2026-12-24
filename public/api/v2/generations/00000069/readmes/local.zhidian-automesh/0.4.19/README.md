# 织点自动布点 · Turboism 插件

**0.4.19 · Windows x64 · 非官方改编**

基于 [Teaseedw（茶籽qnq）的织点](https://github.com/Teaseedw/Zhidian) v0.2.0 测试版布点引擎，由 HoshimiMuyu（星见Muyu）改编为 Live2D Cubism Editor 的 Turboism 插件。原作版权和修改范围见 [NOTICE](NOTICE)，MIT 许可全文见 [LICENSE](LICENSE)。

## 使用

在 Turboism 的「管理插件」中安装构建出的 JAR 并启用。选中 ArtMesh，打开「自动网格生成」，选择「织点自动布点」。建议先在模型副本上检查轮廓和孔洞。

- 用原生「预置」切换配置，支持追加、覆盖、删除。通过插件菜单导入个人 JSON 或从已有网格学习。
- 可调整图层类型、整体密度、内部密度、护边排数和点距等。护边最小点距下方提供九项数值微调。
- 「仅护边互连」保留未连线的内部点。若只需要护边点，同时勾选「内部不出现额外点」。

## 源码与构建

这是插件源码仓库。Java 接入代码在 [src/main/java](src/main/java)，Python 工作进程和配置在 [runtime](runtime)，测试在 [src/test/java](src/test/java) 和 [tools](tools)。不含上游引擎源码副本、预编译运行时、SDK、安装包或模型素材。

使用 JDK 17、Gradle 8.10.2 和 Turboism 0.70.17-beta.2。在项目根目录准备以下本地文件，均已排除出版本控制。

| 文件 | 来源及用途 |
| --- | --- |
| libs/turboism-sdk-0.70.17-beta.2.jar | [Turboism 公开 SDK](https://turboism.dev/docs/en/reference/sdk-api) |
| libs/turboism-event-processor-0.70.17-beta.2.jar | 同版本注解处理器 |
| src/main/resources/engine/zhidian-runtime.zip | 插件开发包的基础运行时，含 Windows Python 3.11、原版模块、预置和组件声明。也可从已有 0.4.19 JAR 的 engine/ 目录提取同名文件。原版桌面程序的 ZIP 不能直接替代。 |
| src/test/resources/chazi.json | 原版测试包 profiles/chazi.json，仅测试需要 |
| src/test/resources/skirt.png | 原开发项目的回归测试样图，仅测试需要。用不同图片会改变顶点数断言。 |

运行 `gradle jar` 构建到 build/libs。准备好测试资源后运行 `gradle releaseJar`，通过回归及打包检查后输出至 dist。仅克隆本仓库无法独立构建，缺少本地运行时时请联系维护者。历史版本对比任务另需旧版 SDK 和插件。

## 许可与分发

Copyright (c) 2026 Teaseedw (茶籽qnq)

插件源码沿用 MIT。原版测试包的组件和参考说明保存在 [原始组件说明](docs/UPSTREAM-COMPONENTS.txt)。如需分发含运行时的 JAR，请另外核对 Python、Triangle 及其他依赖的授权、源码提供和声明要求，保留运行时内的 notices。插件的 MIT 许可不覆盖这些依赖。