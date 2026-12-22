# Drawing 图灵 · 快速上手

[返回首页](../README.md)　·　[开发与验证](../gpui/README.md)　·　[工程示例](../examples/projects)

## 运行 Windows 便携版

1. 登录 GitHub，进入 [Drawing Windows](https://github.com/liueggy/Drawing/actions/workflows/gpui-windows.yml)，选择成功的构建。在页面底部的 **Artifacts** 中下载 `Drawing-Windows-x64`。
2. 解压完整目录，保留 `runtime/` 和 `licenses/`。双击 `Drawing.exe` 即可运行，无需另装 Rust、Visual Studio 或 Node.js。
3. 第一次启动会显示空白工作区。打开下方任一示例即可开始，草图、参数修改和出图都能在本地完成。

## 试试首页里的模型

点击文件名，在 GitHub 文件页选择 **Download raw file**。保留 `.drawingcad` 扩展名，在 Drawing 中按 `Ctrl+O` 打开。

| 工程 | 可以尝试 |
| --- | --- |
| [双层支架](../examples/projects/stand.drawingcad) | 打开「参数」，将支柱高度从 34 mm 改为 46 mm，检查上板位置和装配总高。 |
| [加高后的支架](../examples/projects/tall.drawingcad) | 对照原始支架，检查工程图中的总高是否变为 60 mm。 |
| [开孔面板](../examples/projects/panel.drawingcad) | 旋转查看厚度、窗口、圆角和孔位，核对 120 × 70 × 6 mm 的外形。 |
| [双导杆平口钳](../examples/projects/vise.drawingcad) | 预览运动和分解，点击「整套出图」，对照[总装 PDF](../examples/vise.pdf)和物料清单。 |

首页动图和三维对比图使用 0.15.0 的 CPU 兼容视口渲染。草图来自[面板轮廓](../examples/panel.drawing)，蓝底工程图取自模型导出的 SVG。画面为排版预览，输出文件保留图框和原始比例。

## 用 Agent 修改设计

1. 在「设计助手」中打开「Agent 设置」，填写兼容 OpenAI Chat Completions 的地址与 API Key。点击「拉取模型」并搜索选择，或直接输入模型 ID，再启用 Agent。
2. 打开双层支架，选「修改当前」，输入「把支柱高度改为 46 mm，保持底板尺寸不变」。按 `Ctrl+Enter` 发送。
3. 核对草案、尺寸与干涉提示，需要时通过「参数」微调。点击「采纳草案」，按 `Ctrl+S` 保存独立工程。
4. 从图片开始时，选「新建模型」，使用支持视觉的模型并附上 JPG、PNG 或 WebP 文件。标明已知尺寸，逐项复核推断值。

## 操作与输出

| 操作 | 快捷方式 |
| --- | --- |
| 新建、打开、保存 | `Ctrl+N`、`Ctrl+O`、`Ctrl+S` |
| 旋转、平移、缩放 | 左键拖动、右键拖动、滚轮 |
| 编辑草图尺寸、撤销、重做 | `F2`、`Ctrl+Z`、`Ctrl+Y` |

「工程图」支持消隐投影、尺寸标注和[自定义 DXF 图框](../examples/A4.dxf)。按需导出 STEP、STL、DXF、SVG、矢量 PDF 或整套 ZIP。运动和分解只影响预览，工程图使用静态装配坐标。

## 配置与数据

- 拉取模型列表只请求 `/models`。发送建模指令时，参考图会去除文件元数据后交给选定的服务。工程、导出文件和诊断日志均不包含 API Key 或原始参考图。
- Key 默认仅在本次会话使用。Windows 可选择「记住 API Key」，使用当前用户的 DPAPI 加密保存。远程地址要求 HTTPS，本机回环地址可用 HTTP，客户端不跟随重定向。
- 启动时恢复最近采纳的三维工程，草图有独立恢复记录。重要版本请另存为独立的 `.drawingcad` 文件。

## 源码与许可

当前 Windows 版使用 Rust、GPUI Kit 和 SolidCraft 的独立 wgpu 视口，支持 4× MSAA 和 CPU 兼容模式。实体构造和文件输出由本地 Replicad 与 Open CASCADE 完成。

| 模块 | 入口 |
| --- | --- |
| 工作台、Agent、视口 | [gpui/src](../gpui/src) |
| 本地建模进程 | [native/worker.mjs](../native/worker.mjs) |
| 草图、约束与校验 | [src](../src) |
| 模型、装配与投影 | [ui](../ui) |
| 构建、测试与工程文件校验 | [scripts](../scripts) |

[第三方组件](../THIRD_PARTY.txt) · [Open CASCADE](../OCCT.md) · [SolidCraft 上游说明](../gpui/vendor/solidcraft/UPSTREAM.md) · [许可文件](../licenses)
