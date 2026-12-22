# Drawing · 滑台交互演示

- [Drawing 可编辑工程](../../examples/projects/linear-stage.drawingcad)：在正式版使用“打开”，可切换正视、俯视、轴测、位移、分解和复位。
- [浏览器交互预览](linear-stage.html)：下载该 HTML 文件后在支持 WebGL 的浏览器中打开。全部模型数据内置，不请求网络，不需要 API Key；外部 GitHub 链接仅在主动点击时打开。
- [总装图](../../examples/linear-stage.pdf) · [整套出图 ZIP](../../examples/linear-stage.zip)。

模型的 11 个零件定义、20 个实例由 Drawing 的 CAD 工作者生成真实实体；初始装配与 25%、50%、75%、100% 五个静态位姿的实体干涉检查均未发现体积重叠。运动为预设位姿演示，丝杆以简化轴表示。出图包来自 Drawing 正式版原生整套出图，包含总装及 11 张单件矢量 PDF、STEP、STL、DXF、SVG、BOM。

首页 GIF 从同一 CAD 实体网格和工程中的运动、分解参数渲染；离线 WebGL 展示器直接读取同一套网格。HTML 为独立只读演示，不替代桌面编辑器。
