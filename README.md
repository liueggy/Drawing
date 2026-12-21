<div align="center">
  <img src="assets/Drawing.png" width="84" alt="图灵应用图标">
  <h1>Drawing · 图灵</h1>
  <p><strong>面向机械设计的原生桌面 CAD 工作台</strong></p>
  <p>0.14.0 测试版 · Windows x64 / Linux x64 · Rust + Open CASCADE</p>
  <p><a href="native/README.md">安装与使用</a> · <a href="examples/vise.pdf">查看工程图</a> · <a href="#从源码运行">从源码运行</a></p>
</div>

在左侧描述零件，或在右侧点选要修改的对象。Agent 提出草案，你可以检查尺寸、微调参数、放弃修改或采纳结果，再从同一份模型生成工程图。

![双导杆平口钳装配体，左侧是设计助手和零件清单，右侧是三维视图、运动与分解控件](docs/images/workbench.png)

## 第一次试用

安装包自带建模内核和运行环境。首次启动后，点击设计助手旁的齿轮，选择 **运行离线自检**。通过后，可在本地模式直接发送下面的指令，无需 API 密钥。

```text
安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5
```

1. **检查草案**。拖动旋转模型，切换到「工程图」，核对外形、孔位和板厚。所有长度均以毫米计。
2. **调整尺寸**。发送「长度改为 126 mm」，或点「微调」修改参数。检查新边距，满意后点「采纳」。
3. **交付文件**。点「导出」保存可重开的 `.drawingcad` 项目和交换文件。只需纸质图纸时，点「PDF / 打印」，在系统阅读器中按实际大小打印。

想试装配体？打开[双导杆平口钳](examples/vise.json)，采纳后点「整套出图」。两个导杆共用一种零件定义，5 个实例会生成 1 张总装图和 4 张单件图。后台出图时仍可操作前台模型。可对照[实测总装图 PDF](examples/vise.pdf)检查结果。

## 从草图到工程图

![草图编辑器中的面板、开窗、孔位以及辅助线，左侧可设置厚度、圆角、倒角和沉孔](docs/images/sketch.png)

| 工作环节 | 可用功能 | 示例 |
| --- | --- | --- |
| 二维草图 | 直线、矩形、圆、网格吸附、分层和数值编辑 | [面板草图](examples/panel.drawing) |
| 三维零件 | 闭合轮廓拉伸、开孔、开窗、倒角、圆角和沉孔 | [轴承座](examples/bearing.json) |
| 多件装配 | 选中实例、检查静态干涉、预览运动和分解 | [双层支架](examples/stand.json) |
| 工程制图 | 正交投影、尺寸标注、自定义毫米制 DXF 图框 | [A4 模板](examples/A4.dxf) |
| 文件交付 | STEP、STL、DXF、SVG、矢量 PDF、整套 ZIP 和 BOM | [导出说明](native/README.md#整套出图) |

草图拉伸使用一个外轮廓。隐藏的外框和开孔仍参与建模，辅助层不参与。运动预览用于观察机构，导出采用静态装配位置。加工前请独立确认尺寸、公差和可制造性。

## 选择工作方式

- **本地模式**支持预设指令、手工草图、建模和出图。项目和恢复副本保存在本机。
- **模型服务**可在齿轮菜单配置兼容 Chat Completions 的接口。使用支持视觉的模型时可附加 JPEG 图纸或实物照片。请提供已知尺寸作为参照，并逐项复核模型推断的参数。
- **数据与诊断**。启用外部服务后，发送指令会把相关设计上下文和所附原图发给该服务。密钥只在当前会话使用。日志记录时间、事件与耗时，约 32 KiB 轮换一次，保留一份备份。报告问题时请勿附带项目恢复文件或密钥。

## 从源码运行

以下命令适用于 Debian 13 或 Ubuntu 24.04 的 x86-64 桌面环境，需要 X11 或 XWayland、OpenGL、稳定版 Rust、Node.js 24 和 npm。在仓库根目录执行。

```sh
sudo apt install build-essential pkg-config python3-fonttools fonts-noto-cjk \
  libgl1 libegl1 libxkbcommon-x11-0 libxi6 libxcursor1 libxrandr2
npm ci
node native/build-worker.mjs
ln -sf "$(command -v node)" dist/native/node
python3 native/font.py
python3 native/sample.py
cargo build --release --locked --manifest-path native/Cargo.toml
./native/target/release/drawing-native --self-test
./native/target/release/drawing-native
```

开发构建使用本机的 Node.js。发布包将运行环境与应用一起分发。Windows 交叉编译、Linux 打包和依赖版本见[构建指南](native/README.md#从源码构建)。

### 验证修改

```sh
cargo test --release --locked --manifest-path native/Cargo.toml
node --test tests/solid.mjs tests/model.mjs tests/mates.mjs
python3 native/check.py dist/native
```

集成测试使用本地模拟服务。已安装 CadQuery 和 ezdxf 时，在最后一条命令后加 `--verify`，可独立回读 STEP 和 DXF。也可以用 [verify_cad.py](scripts/verify_cad.py) 检查自己导出的整套 ZIP。

## 代码导航

| 位置 | 职责 |
| --- | --- |
| [native/src](native/src) | Rust 原生界面、OpenGL 视图、任务管理、草图、PDF 和批量导出 |
| [native/worker.mjs](native/worker.mjs) | 独立 Node.js 工作进程，调用 Replicad 和 Open CASCADE WASM |
| [src](src) | Rust 草图数据、命令校验与命令行工具 |
| [ui](ui) | 共享建模、装配、工程图模块和早期界面 |
| [examples](examples) | 可修改的草图、模型、图框与输出示例 |

当前原生应用不依赖 Electron、Chromium 或 WebView。仓库保留[历史版本说明](docs/legacy.md)和旧版实现，供回归测试与兼容性维护使用。

第三方组件及其授权说明见 [THIRD_PARTY.txt](THIRD_PARTY.txt)、[OCCT.md](OCCT.md) 和 [licenses](licenses)。
