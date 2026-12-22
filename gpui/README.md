# Drawing 0.15.0 — Windows 原生工作台

## 功能和操作

- 首次启动为空白工作区。打开可编辑工程，或从草图、文字和图片建立草案。自动恢复最近采纳的工程与手动草图。
- 标准文件操作：新建、打开、保存、参数、整套出图、导出。新建当前工程不会删除已有文件；采纳草案后才更新恢复记录。
- 设计助手：兼容 Chat Completions API，按用户指令发送参考图。模型发现支持 Base URL、完整 completions 地址及 models 路径；可搜索选择也可手填 ID。Key 默认仅会话保存，Windows 支持用户主动选择 DPAPI 加密记住 Key。配置取消不覆盖已有配置。
- 模型：旋转、平移、缩放、选取实例、分解及运动预览、精确参数编辑。草图：直线、矩形、圆、图层、吸附、尺寸输入、撤销/重做，支持拉伸。
- 工程图：正视、俯视、轴测、纸张适配、DXF 图框、矢量 PDF、STEP/STL、DXF、BOM 与装配出图。背景和屏幕网格不会写入 PDF。

## 渲染与数据

GPU 视口使用 SolidCraft v0.66.0 的独立 wgpu 渲染器和保留的 GPU 场景，1200×864、4× MSAA；CPU 兼容模式显式标记。许可及精确上游提交见 [vendor/solidcraft/UPSTREAM.md](vendor/solidcraft/UPSTREAM.md)。几何建模内核、装配位姿和工程输出仍由原有 OCCT worker 完成。

参考图 JPG/PNG/WebP 单文件上限 16 MB，在本地解码、纠正方向、缩放、去除文件元数据。追问尺寸或请求失败会保留参考图；成功生成草案后清除待发送附件。Key 和照片不写入 CAD 工程。HTTP 只允许本机回环，远程必须使用 HTTPS，不跟随重定向。模型列表验证不等同于模型视觉能力验证。

## 构建

Windows x64，Rust 1.100.1，Node.js 24，Visual Studio C++ Build Tools 与 Windows SDK。运行时仅需完整便携目录。

```powershell
rustup toolchain install 1.100.1 --profile minimal --component rustfmt
& .\gpui\build-windows.ps1 -InstallDir D:\Drawing
# 有硬件 GPU 的机器额外指定 -VerifyGpu
```

启动便携目录的 `Drawing.exe`，保留 `runtime/`、`licenses/`。开发时 `dist/native/` 为 CAD worker 运行目录。

## 验证

在专用测试档案中运行：

```powershell
$env:DRAWING_GPUI_PROFILE = Join-Path ([IO.Path]::GetTempPath()) ('drawing-check-'+[guid]::NewGuid().ToString('N'))
$p = Start-Process D:\Drawing\Drawing.exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'CAD test failed' }
$p = Start-Process D:\Drawing\Drawing.exe -ArgumentList '--production-self-test' -WindowStyle Hidden -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Profile/save test failed' }
python scripts/gpui_agent_check.py D:\Drawing\runtime D:\Drawing\Drawing.exe
$p = Start-Process D:\Drawing\Drawing.exe -ArgumentList '--gpu-self-test' -WindowStyle Hidden -Wait -PassThru
if ($p.ExitCode -ne 0) { throw 'Hardware GPU test failed' }
Remove-Item Env:DRAWING_GPUI_PROFILE
```

纯本地几何测试验证四孔板、精确尺寸编辑、恢复、STEP/STL/DXF、矢量 PDF、零件归档；模拟 Agent 测试使用回环 HTTP 服务及虚构密钥，验证模型列表、错误处理、图片追问与实际 CAD 构建；正式版自检验证空白草图、加密配置及工程保存重开；GPU 验证独立测试实际硬件，云端 CI 不强制拥有物理 GPU。
