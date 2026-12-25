# dsh-super-cards

给 **dsh-go** 手机 App 用的原生卡片插件：让助手用卡片回答，而不是一大段 Markdown。

模型多一个 `dsh_cards` 工具，可以把结构化内容渲染成 App 原生视图——指标、表格、图表、时间线、进度、看板、饼图等；加号面板里也会多一个「卡片」入口，打开是演示和提示词。

## 安装

```sh
# 本地目录
dsh plugin --profile web add /path/to/dsh-super-cards

# 或从 GitHub
dsh plugin --profile web add github:Cyrene-xl/dsh-go-super-cards
```

> 注意：npm 上 `dsh-super-cards` 这个包名已被另一个项目占用，暂未发布 npm 版；要用 npm 得先改名（例如 scoped 包名），README 和安装命令需同步修改。
>
> 兼容性：0.1.1 起要求 DSH `^0.3.0-rc.2`；0.1.0 只支持 0.2.x。

装完在 dsh-go 里重启一次引擎（设置 → 引擎 → 重启），模型工具和面板才会加载。

## 用法

对助手说「用卡片展示……」，或直接要求某种块，例如：

- 「把这三个数字做成指标卡」
- 「用饼图展示支出构成」
- 「把季度数据做成表格和走势图」

加号面板 → **卡片** 里可以看演示、复制提示词。

## 支持的块

`text`、`heading`、`quote`、`callout`、`metric`、`metrics`、`table`、`keyValue`、`list`、`chart`（bar/hbar/line/donut）、`pie`、`photo`、`image`、`progress`、`steps`、`compare`、`timeline`、`tags`、`code`、`diff`、`divider`、`kanban`。

## 图片

工具卡视图有 **8 KiB** 上限，卡片里的图片只能是很小的内嵌图：

- `pie`、`photo` 会用本机 `python3 + Pillow` 现场压缩，缺依赖时会给出明确报错，其它块照常工作；
- 想要清晰大图，把图片放进会话工作区，在正文里用 Markdown 图片引用（`![说明](photo.jpg)`），App 会按工作区文件读取；
- `photo` 从插件自己的 `assets/` 目录取图（把图片放进去，文件名写进 `src`）。

## 依赖与隐私

- 运行时只在本机工作，不联网；
- `pie` / `photo` 会调用本机的 `python3`（需要 Pillow），只读插件 `assets/` 里的图片；
- 不写用户文件、不读会话内容以外的数据。

可选安装 Pillow：

```sh
pip install pillow
```

## 许可

MIT，见 [LICENSE](LICENSE)。
