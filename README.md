# Drawing 图灵 · 0.1.0

一个使用 Rust 几何内核的离线参数化板件工作台。示例是环境传感器的上盖、主控板轮廓和底板。这个版本验证从修改尺寸、检查装配到交付单件文件的流程，暂不包含通用草图编辑器、电路设计、商业 CAD 联动或聊天助手。

## 直接使用

解压后用现代浏览器打开 Drawing.html。设备内存较小时可用 Drawing-2D.html，轻量版去掉了三维渲染器，保留相同的 Rust 内核、参数和文件导出。运行时不需要安装开发工具或访问网络。浏览器需支持 WebAssembly 和 Web Workers。三维视图需要 WebGL 2，不可用时显示二维图。

1. 在工程树中选择板件。手机上点选左侧面板图标打开工程树，右侧滑杆图标打开属性。
2. 输入尺寸后按回车。宽度、深度、圆角、安装孔和层间距会在三件之间联动。主控板厚度固定为 1.6 mm。层间距为相邻两板表面的净距，分解滑块只影响预览。
3. 在三维画布中拖动旋转、右键平移、滚轮缩放，按 F 复位。可隐藏单件，点击工程图查看所选板件的二维尺寸。用 Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做。
4. 点击保存或 Ctrl/Cmd+S 下载 .drawing 参数快照，打开可以恢复该快照。浏览器尝试以 localStorage 保存最近一份草稿，受本地文件来源和隐私设置影响。切换设备、版本或清理缓存前请保存文件。各窗口共用同一来源时最后写入的草稿会覆盖前一份。
5. 导出可选 DXF、STL 或两者。默认一次一个任务，可选双任务并行。任务使用提交那一刻的尺寸。任务中心支持下载、取消与重试，最近 12 条结果只在本次页面会话保留。关闭页面前请下载文件。

### 输出约定

所有坐标以毫米为单位，原点在每件下表面中心。DXF 使用直线、圆弧和圆，轮廓与开孔位于 OUTLINE 和 CUT 层。二维视图的尺寸注释不写入 DXF。二进制 STL 每个整圆用 48 段近似，导入其他软件时选毫米。电子元件、指示灯、铜柱、丝印和配色仅用于示意，不写入机械文件。本例不包含完整 PCB、电气连接、材料、公差、强度、碰撞或可制造性验证。请勿直接投产。

## 命令行与自动化

Linux 压缩包中的 drawing 为 x86_64 命令行程序。也可以在 Windows、macOS 或 Linux 从源码构建。用原生执行器生成相同文件时不需要启动浏览器。传入新目录，已有目录会被拒绝。成功后 stdout 输出 JSON 结果，失败时进程返回非零状态。

```sh
cargo build --release --locked
./target/release/drawing sample > design.json
./target/release/drawing export design.json parts 2
```

.drawing 与 design.json 采用同一份八字段 JSON。样例见 examples/sensor.drawing。工作进程数可选 1 或 2，默认 1。每个文件由独立子进程生成，先写临时文件再改名。各文件独立交付，批次整体不具备原子性。网页使用临时 Worker，与原生进程的故障隔离强度不同。

## 从源码构建

原生和离线工作台共用 src/lib.rs，前端使用 JavaScript、Three.js 和 Lucide。验证环境为 Rust 1.100.1、Node.js 24 和 Linux x86_64。工作台的构建脚本把 Wasm、前端资源与第三方声明打包到两个独立 HTML 中。

```sh
rustup target add wasm32-unknown-unknown
npm ci --ignore-scripts
npm run build
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --release --locked
```

浏览器回归测试使用 Python 3.12 和 Chromium。测试在本地拦截加载构建产物，不连接外部站点。

```sh
python -m pip install playwright psutil
python -m playwright install chromium
python scripts/smoke.py
python scripts/memory.py
```

最后一项按 Linux PSS 统计新启动的 Chromium 进程树。详见 BENCHMARK.md。原生测试覆盖几何、边界、网格闭合及串并行输出一致性。浏览器测试比较六个文件与原生结果是否逐字节一致。GitHub Actions 配置了三平台原生构建及 Linux 浏览器测试，需将代码推送到启用 Actions 的仓库后才会远程执行。

第三方依赖许可见 THIRD_PARTY.txt。
