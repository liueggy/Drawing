# 将 Agent 接到 Drawing

## 先试一次

点击顶部 Agent 图标，选择「预览」。内置任务用 10 步生成一块 100 × 60 mm 显示屏安装板，四角开直径 3.2 mm 的孔，孔心离相邻边 7 mm。最后将窗口从 40 × 22 mm 调整为 44 × 22 mm，删除临时中心线。这里只画二维轮廓，实际装配前请核对孔径、装配间隙和材料。

- 时间线中高亮的行是刚执行的步骤。蓝色虚线表示下一步几何，绿色表示新图元，橙色表示修改，红色虚线提示旧轮廓或待移除图元。结束时只展示最终几何。
- 三档速度的目标步间隔为 1800、900 和 120 毫秒，实际间隔受浏览器调度影响。暂停后可单步前进。点击右侧步骤或拖动进度滑杆能跳到指定步骤，滑至最左端查看原图，最右端检查最终结果。只有到达最后一步且输入已结束才可应用。切到工程图或装配会暂停回放，切回草图可继续。
- 预览期间仍能平移、缩放和适应窗口。原草图暂时只读，取消、关闭或刷新都会丢弃未应用的步骤。点击「应用」一次性替换草图，Ctrl/Cmd+Z 整批撤销。应用后请手动保存 .drawing 文件。
- 使用助手标题旁边的文件夹按钮导入 JSON 任务，下载按钮可保存任务，回转箭头恢复示例任务。手机端从顶部机器人图标打开或收起面板。
- 手动编辑和自动化共用 Rust 的图元校验与命令执行。当前只支持一份活动的草图预览，无内置语言模型，不向外部服务传输设计。

## 生成实体

应用预览后，在「二维草图」点击「拉伸」生成 STEP 和 STL。也可让本地 Agent 先执行 Rust 的 apply 命令，再调用 `node scripts/solid.mjs mount.drawing mount-output 3 0`。后者需要源码和 npm 依赖，成功后输出 JSON 摘要。草图回放与实体导出分开执行，外部任务无法通过草图文件提供脚本或写入路径。

## 文件协议 drawing.plan/1

完整任务见 [mount.json](examples/mount.json)。下面的任务只追加一个圆，不清空原图。

```json
{
  "format": "drawing.plan/1",
  "title": "追加安装孔",
  "steps": [
    {
      "label": "在原点开直径 3.2 mm 的孔",
      "command": {
        "op": "add",
        "entity": {"kind":"circle","layer":1,"x":0,"y":0,"a":1.6,"b":0}
      }
    }
  ]
}
```

| op | 其他字段 | 作用 |
| --- | --- | --- |
| add | entity | 在末尾添加图元 |
| replace | index, entity | 替换指定图元 |
| remove | index | 移除指定图元 |
| clear | 无 | 清空当前草图副本 |

index 从 0 开始，以执行到当前步时的图元顺序为准。删除会使后面的索引前移。任务文件不绑定原始文档，应用前请核对目标，尤其是按索引修改的任务。重复运行 add 会继续追加。

所有图元都包含 kind、layer、x、y、a、b。单位为毫米，Y 轴向上。line 的 x、y 是起点，a、b 为终点。rect 用左下角和正宽高。circle 用圆心和正半径 a，b 固定为 0。图层编号 0、1、2 分别代表轮廓、开孔、辅助线。浏览器会拒绝修改隐藏或锁定的图层。命令行的输入文件没有图层锁定信息。

任务最多 512 KiB，1 到 256 步。标题与每个步骤名称为 1 至 80 个字符，不能全为空白或含控制字符。任一步结束时最多 1000 个图元。命令不支持脚本、网络请求或本地文件路径。完整任务先在副本上全部验证，再开始预览。流式输入拒绝非法步骤，保留已接收的合法前缀，需要补发修正步骤或取消。

## 页面内接口

在已加载 Drawing 的同一页面中使用。以下示例演示逐条发送，finish 只表示输入结束，仍需在画布确认。

```js
const api = window.DrawingAgent
const snapshot = api.inspect()
const stream = api.connect('中心安装孔', snapshot.revision)
stream.send({
  label: '绘制圆孔',
  command: {op:'add',entity:{kind:'circle',layer:1,x:0,y:0,a:1.6,b:0}}
})
stream.finish()
```

- inspect() 返回已提交草图的副本，含 format、entities、revision 和 blocked。blocked 为不可编辑图层的位掩码。revision 在本页修改、撤销或重做后递增，重新加载页面后重置。
- run(plan, revision) 预览完整任务。connect(title, revision) 返回带 send(step) 和 finish() 的命令流。两者均拒绝旧版本或并发写入。已取消、已结束的流不能再次发送命令。
- pause()、resume()、cancel() 控制当前任务。seek(n) 暂停并查看前 n 步执行后的图形，n 从 0 到当前已接收的步数。status() 返回 state、step、total 和 revision。state 取 idle、waiting、playing、paused、review。step 为实际执行步数，total 是目前收到的总步数。监听 window 的 drawing:agent 事件，从 event.detail 读取同样的状态。界面刷新可能多次通知同一步。
- 只有用户在界面点击「应用」才会提交预览。页面接口仅供可信调用方使用，能够执行任意页面脚本的调用方也能直接控制网页。

## 本地进程接入

可选的 Python 示例会启动一个临时 Chromium 窗口，将本地 HTML 作为页面响应。无需监听端口。只使用离线工作台时不需要安装 Python 或 Playwright。

```sh
python -m pip install playwright
python -m playwright install chromium
python scripts/live_agent.py --plan examples/mount.json
```

不带 --plan 时从标准输入逐行接收 UTF-8 JSON，每行是一个包含 label 和 command 的步骤对象。每次发送后刷新输出，关闭标准输入表示结束。程序将接收时的执行进度以 JSON 输出到标准输出。窗口内点击「保存」或「导出」会把下载写入当前工作目录下新建的 Drawing-编号 文件，临时浏览器关闭后不会保留缓存。可用 --html 指定构建产物的位置。

```sh
printf '%s\n' '{"label":"中心孔","command":{"op":"add","entity":{"kind":"circle","layer":1,"x":0,"y":0,"a":1.6,"b":0}}}' | python scripts/live_agent.py
```

只需无界面批处理时使用 Rust 命令行。以下命令从空图执行任务并导出 DXF。将短横线换为已有 .drawing 草图路径可在其副本上执行。输出必须是新文件。桌面体验包中的 Linux 可执行文件为 ./drawing-linux-x86_64。

```sh
./target/release/drawing apply - examples/mount.json mount.drawing
./target/release/drawing sketch mount.drawing mount.dxf
```
