<div align="center">
  <img src="assets/Drawing.png" width="84" alt="Drawing 图标">
  <h1>Drawing · 图灵</h1>
  <p><strong>面向实际设计流程的智能原生 CAD 工作台</strong></p>
  <p>Windows x64 · 0.15.0 · Rust / GPUI Kit / Open CASCADE / SolidCraft GPU 视口</p>
</div>

Drawing 将设计对话、参数化三维建模、二维草图、装配检查与工程图出图放在同一个原生桌面工作台中。图片与自然语言形成可审核的建模草案，实际实体构造、测量与文件导出由本地 CAD 引擎完成。

## 安装与使用

在 [GitHub Actions 的 Windows 构建](https://github.com/liueggy/Drawing/actions/workflows/gpui-windows.yml) 中选择已成功的构建并下载 Windows x64 工件，解压完整目录后启动 **Drawing.exe**。请保留同目录的 `runtime/` 和 `licenses/`。运行便携版不需要安装 Visual Studio、Rust 或 Node.js。

首次启动为干净工作区，不包含自动生成的示例模型；若有最近采纳的工程，则恢复该工程。

1. 点击左侧设计助手的 **Agent 设置**，填写 OpenAI 兼容 API 地址及 Key，点击「拉取模型」，搜索选择模型或手动填写模型 ID，再启用 Agent。
2. 输入设计要求，并提供关键尺寸。也可添加 JPG、PNG、WebP 图片作为参考，选择「新建模型」或「修改当前」。模型须支持视觉输入。
3. 检查生成的草案、零件尺寸及干涉提示。通过「参数」精确编辑；确认后点击「采纳草案」。
4. 使用「保存」将可编辑工程保存为 `.drawingcad`；通过「工程图」检查投影、尺寸与图框。选择「导出」或「整套出图」生成对应文件。

草图编辑、打开工程、参数修改与文件导出使用本地 CAD 工作流，不要求配置模型服务。

## 功能

| 工作区 | 主要操作 |
| --- | --- |
| 三维模型 | 实体建模、孔槽、圆角和倒角；实例选择、参数编辑、装配运动与爆炸视图 |
| 二维草图 | 直线、矩形、圆、图层、吸附、精确尺寸编辑、撤销和重做、参数化拉伸 |
| 工程图 | 消隐投影、尺寸标注、DXF 图框、矢量 PDF、装配图及单件图 |
| 文件 | 可编辑 `.drawingcad` 工程、STEP、STL、DXF、SVG、孔表、BOM 和整套出图 ZIP |
| Agent | OpenAI 兼容 Chat Completions，模型列表发现与搜索，参考图片、多轮尺寸追问、草案审核 |

常用快捷键：`Ctrl+N` 新建，`Ctrl+O` 打开，`Ctrl+S` 保存；设计指令 `Ctrl+Enter` 发送；草图画布 `F2` 编辑尺寸、`Ctrl+Z` 撤销、`Ctrl+Y` 重做。三维画布左键旋转、右键平移、滚轮缩放。

GPU 模式采用 SolidCraft v0.66.0 的独立 wgpu 视口，持续 4× MSAA 抗锯齿；无合适硬件时使用明确标记的 CPU 兼容视口。原始 CAD 几何仍使用 OCCT，不受渲染方式影响。

## 配置及数据

图像仅在发送建模指令时提交到用户选择的 API。程序重新编码参考图片以去除文件元数据。拉取模型列表只请求 `/models`，不提交图像、建模指令或工程内容。

Key 默认仅留在本次会话。Windows 可选择「记住 API Key」，使用当前用户的 DPAPI 加密保存。远程接口要求 HTTPS；本机回环接口可用 HTTP，不跟随重定向。工程、导出文件与诊断日志不包含 API Key 或原始参考图。

三维恢复记录保存最近采纳的工程，草图有独立本地恢复记录。重要项目应使用「保存」或「导出」创建独立文件。照片无法提供所有精确尺寸；必要时 Agent 会提出明确的尺寸问题。运动与分解仅用于预览，不改变工程图及导出装配坐标。

## 源码构建与验证

Windows x64 开发环境：Rust 1.100.1、Node.js 24、Visual Studio C++ Build Tools 和 Windows SDK。

```powershell
rustup toolchain install 1.100.1 --profile minimal --component rustfmt
& .\gpui\build-windows.ps1 -InstallDir D:\Drawing
```

可在有显卡的机器上附加 `-VerifyGpu`。Windows 构建脚本将 CAD 运行库和许可证与应用一起打包。详细开发和验证流程见 [GPUI 版说明](gpui/README.md)。

自动化测试包含真实 CAD 实体构建、精确尺寸修改、保存重开、工程图和导出、回环模拟 Agent 测试，以及独立硬件 GPU 测试入口。真实的 API 服务须由使用者提供相应账号和视觉模型；本地模拟测试不消耗在线模型额度。

## 架构与开源许可

| 路径 | 职责 |
| --- | --- |
| [gpui/src](gpui/src) | Rust / GPUI Kit 工作台、交互、Agent 配置、视口适配 |
| [gpui/vendor/solidcraft](gpui/vendor/solidcraft/UPSTREAM.md) | 固定版本的 SolidCraft 独立视口及上游许可 |
| [native/worker.mjs](native/worker.mjs) | 本地 Node.js CAD worker，Replicad / Open CASCADE WASM |
| [src](src) | Rust 草图、约束与校验 |
| [ui](ui) | 模型、装配、投影和工程图数据逻辑 |
| [scripts](scripts) | 测试、构建与独立工程文件校验 |

旧版 Native 和 Web 实现仍保留在仓库供历史维护，当前 Windows 工作台以 GPUI 版为主。原示例文件只作为开发与回归测试资料，不作为正式应用的启动内容。

第三方许可与归属：[THIRD_PARTY.txt](THIRD_PARTY.txt)、[OCCT.md](OCCT.md)、[SolidCraft 上游说明](gpui/vendor/solidcraft/UPSTREAM.md)、[licenses](licenses)。
