# Drawing 0.12 · Open CASCADE Technology

Drawing 使用 Open CASCADE Technology（OCCT，Open CASCADE SAS）及其 WebAssembly 绑定生成草图实体。Drawing-OCCT.js 是独立、可更换的内核文件。该文件和下载的工作台应来自同一份可信构建。浏览器运行时不会访问 CDN。

## 维护边界

- ui/model-core.mjs 调用 Replicad 的特征、变换和投影接口。ui/assembly-step.mjs 基于 Replicad 1.2.2 的 src/export/assemblyExporter.ts 改写，使用 XCAF 的 AddComponent 生成带位置与复用定义的 STEP 装配。上游 MIT 声明见 OCCT-NOTICES.txt。
- 工程图通过 @tarikjabiri/dxf 写出，dxf-parser 读取图框，svgpath 与 simplify-js 处理投影曲线。界面过渡使用 Web Animations API。依赖许可另见 THIRD_PARTY.txt。

- 轮廓拉伸、圆角、切除、拓扑有效性检查、实体性质、网格化和 STEP / STL 写出由 Replicad 和 OCCT 完成。Drawing 只做草图映射、参数范围检查、任务管理和结果展示。体积来自实体，预览来自同一份 STL。
- 适配代码在 ui/solid-core.mjs，浏览器与命令行共用。界面调用 ui/solid-worker.js，命令行入口是 scripts/solid.mjs。Three.js 的 STLLoader 和 OrbitControls 承担浏览器预览。
- 现有 Rust 代码仍处理文档、命令及旧版板件示例和 DXF。为保持旧文件兼容，本轮未改写这部分。继续扩展时优先选用经过验证的几何、交换格式与求解器库。依赖应有可复现版本、可查许可证、适配边界以及真实文件的互操作测试，避免在界面层自行实现 CAD 算法。
- 升级依赖后运行 node --test tests/solid.mjs、python scripts/solid_test.py，并用 FreeCAD 或 CadQuery 读取生成的 STEP，检查实体数量、边界尺寸、开孔与体积。用 python scripts/solid_memory.py 对照内存和运行时间。

## 组件及源码

| 组件 | 版本或来源 | 许可 |
| --- | --- | --- |
| Replicad | 1.2.2，https://github.com/sgenoud/replicad | MIT |
| replicad-opencascadejs | 1.2.1，单线程构建，https://github.com/sgenoud/replicad/tree/5e4ad9bb5a35bb9ae0571e91c25fa1897ba0570c/packages/replicad-opencascadejs | LGPL-2.1-only |
| OpenCascade.js | https://github.com/taucad/opencascade.js/tree/v3.1.0 | LGPL-2.1，附 OCCT 例外 |
| OCCT | V8_0_1，https://github.com/Open-Cascade-SAS/OCCT/tree/b8f597c677811d1f9f4d8a97f5ae2825c0353a42 | LGPL-2.1，附 OCCT 例外 |
| Flatbush | 4.10.0 | ISC |
| opentype.js | 2.0.0 | MIT |

上游构建环境和依赖版本以 OpenCascade.js 的 DEPS.json 为准。另附 Drawing-0.4-kernel-source.zip，含 OCCT、OpenCascade.js、Replicad 绑定生成配置及相关依赖源码。库的许可文本见 OCCT-NOTICES.txt 及各源码目录。FreeType 授权说明见其 docs/FTL.TXT，RapidJSON 的各组件授权见其 license.txt。Drawing 未修改上游 OCCT Wasm 二进制。用户可修改或替换相应库，并可为调试这些修改进行逆向工程。

从 Drawing 源码根目录运行 npm ci --ignore-scripts。要替换内核，可在此后用兼容构建替换 node_modules/replicad-opencascadejs/dist/ 下的 replicad_single.js 和 replicad_single.wasm。上游单线程构建命令见 packages/replicad-opencascadejs/package.json 的 buildSingle，使用 ghcr.io/taucad/opencascade.js:3.1.0-single-threaded 与 build-config/custom_build_single.yml。最后运行 npm run build，将生成的 Drawing-OCCT.js 和 OCCT-NOTICES.txt 放到 HTML 旁即可。

Open CASCADE exception (version 1.0) to GNU LGPL version 2.1.

The object code (i.e. not a source) form of a "work that uses the Library"
can incorporate material from a header file that is part of the Library.
As a special exception to the GNU Lesser General Public License version 2.1,
you may distribute such object code incorporating material from header files
provided with the Open CASCADE Technology libraries (including code of CDL
generic classes) under terms of your choice, provided that you give
prominent notice in supporting documentation to this code that it makes use
of or is based on facilities provided by the Open CASCADE Technology software.

## 0.10 实现说明

- 运动检查、参数化工具和孔表的交互设计参考 [Sculta Rattle](https://github.com/ShuaixinHuang/sculta-rattle)。Drawing 沿用 Replicad 和 Open CASCADE 计算实体与交集，独立实现世界坐标下的多实例运动，无需 Sculta 运行时。未移入该项目的 GPL 源码。
- 使用 d3-contour 提取参考图轮廓，simplify-js 简化曲线，fflate 逐块打包交付文件。许可声明见 THIRD_PARTY.txt。浏览器本机处理流程不依赖远程模型。

## 0.11 装配与标注

- kiwi.js 1.1.3 使用 Cassowary 算法求解静态平移关系，许可为 BSD-3-Clause，许可文本见 THIRD_PARTY.txt。世界轴上的定位基准取自 Open CASCADE 对旋转后实体计算的包围盒。
- @tarikjabiri/dxf 2.10.1 写出带方向角的原生线性尺寸及图形块。升级时使用 scripts/verify_cad.py 检查 DIMENSION 类型位、尺寸样式、显示块内容及换算后的实际毫米数。
