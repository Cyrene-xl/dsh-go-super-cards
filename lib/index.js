// 卡片工坊：让助手用原生卡片回答，而不是一大段 Markdown。
// 1) 注册 render_cards 工具：模型传入 blocks，结果带 dsh-go/view，App 画成卡片。
// 2) 贡献「卡片」面板：同一套视图的演示和提示词。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const name = 'dsh-go-super-cards'

const MAX_BLOCKS = 12
const MAX_NODES = 38
const MAX_CARD_BYTES = 7600

const TONES = new Set(['good', 'warn', 'bad', 'info', 'muted'])
const SIZES = new Set(['display', 'title', 'subtitle', 'body', 'caption', 'mono'])
const WEIGHTS = new Set(['regular', 'medium', 'semibold', 'bold'])
const CHART_KINDS = new Set(['bar', 'hbar', 'line', 'donut'])
const STEP_STATUS = new Set(['done', 'current', 'todo', 'failed'])
const NAMED_COLORS = new Set(['accent', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink', 'gray'])

const PROMPT =
  '用 dsh_cards 工具把下面的回答做成卡片（metric、table、chart、timeline、tags 里挑合适的块），正文里不要再重复同样的内容：\n'

const TEMPLATE = JSON.stringify(
  {
    title: '季度概览',
    blocks: [
      {
        type: 'metrics',
        items: [
          { label: '营收', value: '¥12.4M', tone: 'good' },
          { label: '增长', value: '+18%' },
          { label: '客户', value: '2,480' },
        ],
      },
      {
        type: 'chart',
        kind: 'line',
        categories: ['Q1', 'Q2', 'Q3', 'Q4'],
        series: [{ name: '营收', values: [9.2, 10.1, 11.3, 12.4] }],
      },
      { type: 'table', columns: ['项目', '状态', '负责人'], rows: [['上线', '完成', '小林'], ['回访', '进行中', '阿哲']] },
    ],
  },
  null,
  2,
)

const asText = (value, max = 2000) => {
  if (value === undefined || value === null) return ''
  return (typeof value === 'string' ? value : String(value)).slice(0, max)
}

const asNumber = (value) => {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : undefined
}

const toneOf = (value) => (TONES.has(value) ? value : undefined)
const sizeOf = (value) => (SIZES.has(value) ? value : undefined)
const weightOf = (value) => (WEIGHTS.has(value) ? value : undefined)

function textNode(value, options = {}) {
  const text = asText(value)
  if (text === '') return null
  const node = { type: 'text', text }
  if (options.muted) node.tone = 'muted'
  const size = sizeOf(options.size)
  const weight = weightOf(options.weight)
  const style = {}
  if (size !== undefined) style.size = size
  if (weight !== undefined) style.weight = weight
  if (options.color !== undefined) style.color = options.color
  if (options.italic) style.italic = true
  if (size !== undefined || weight !== undefined || options.italic || options.color !== undefined) node.style = style
  return node
}

function labelNode(value, max = 200) {
  return asText(value, max)
}

function stringList(value, max = 12) {
  if (!Array.isArray(value)) return []
  return value.slice(0, max).map((item) => asText(item, 200)).filter((item) => item !== '')
}


const PIE_SCRIPT = `
import sys, json, io, base64
from PIL import Image, ImageDraw, ImageFont
items = json.load(sys.stdin)
items = [i for i in items if float(i.get("value", 0) or 0) > 0][:8]
if not items:
    sys.exit(2)
palette = ["#3D6FD6", "#DC6530", "#169470", "#B88000", "#D0628F", "#6B58D0", "#2F8FB0", "#A3714C"]
values = [float(i.get("value", 0) or 0) for i in items]
total = sum(values)
pie = 280
W = pie + 40
rowh = 24
rows = (len(items) + 1) // 2
H = pie + 8 + rows * rowh + 8
img = Image.new("RGB", (W, H), (255, 255, 255))
d = ImageDraw.Draw(img)
f = None
for candidate in (
    "/system/fonts/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
):
    try:
        f = ImageFont.truetype(candidate, 14)
        break
    except Exception:
        continue
if f is None:
    f = ImageFont.load_default()
start = -90
ox = 20
for i, it in enumerate(items):
    v = values[i]
    extent = v / total * 360
    color = it.get("color") or palette[i % len(palette)]
    d.pieslice([ox + 2, 4, ox + pie - 2, pie], start=start, end=start + extent, fill=color, outline=(255, 255, 255), width=2)
    x = 12 + (i % 2) * ((W - 24) // 2)
    y = pie + 10 + (i // 2) * rowh
    d.rectangle([x, y + 3, x + 12, y + 15], fill=color)
    label = str(it.get("label") or "")
    pct = v / total * 100
    d.text((x + 18, y), label + " " + str(int(round(pct))) + "%", font=f, fill=(40, 44, 52))
    start += extent
q = img.quantize(colors=48, method=Image.MEDIANCUT)
buf = io.BytesIO()
q.save(buf, format="PNG", optimize=True)
sys.stdout.write(base64.b64encode(buf.getvalue()).decode())
`

const pieCache = new Map()

function renderPie(items) {
  const key = JSON.stringify(items)
  const cached = pieCache.get(key)
  if (cached !== undefined) return cached
  let out
  try {
    out = execFileSync('python3', ['-c', PIE_SCRIPT], {
      input: key,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15000,
    })
  } catch {
    throw new Error('饼图没画出来：本机缺少 python3 + Pillow')
  }
  const b64 = String(out).trim()
  if (b64 === '') throw new Error('饼图没画出来')
  const src = 'data:image/png;base64,' + b64
  if (pieCache.size > 40) pieCache.clear()
  pieCache.set(key, src)
  return src
}


const ASSET_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const PHOTO_SCRIPT = `
import sys, json, io, base64
from PIL import Image
o = json.load(sys.stdin)
im = Image.open(o["path"]).convert("RGB")
w = max(32, int(o.get("width", 360)))
h = max(1, round(im.height * w / im.width))
im = im.resize((w, h), Image.LANCZOS)
q = max(20, min(90, int(o.get("quality", 45))))
buf = io.BytesIO()
im.save(buf, "JPEG", quality=q, optimize=True)
sys.stdout.write(str(h) + " " + base64.b64encode(buf.getvalue()).decode())
`

const photoCache = new Map()

function inlinePhoto(relPath, width, quality) {
  const clean = String(relPath).replace(/^asset:/, '')
  if (!/^[A-Za-z0-9_~-][A-Za-z0-9._~/-]*\.(jpe?g|png|webp)$/i.test(clean) || clean.includes('..')) {
    throw new Error('图片路径不合法')
  }
  const file = join(ASSET_ROOT, clean)
  const key = file + '|' + width + '|' + quality
  const hit = photoCache.get(key)
  if (hit !== undefined) return hit
  let out
  try {
    out = execFileSync('python3', ['-c', PHOTO_SCRIPT], {
      input: JSON.stringify({ path: file, width, quality }),
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 20000,
    }).trim()
  } catch {
    throw new Error('图片压不出来：本机缺少 python3 + Pillow')
  }
  const space = out.indexOf(' ')
  const height = Number(out.slice(0, space))
  const b64 = out.slice(space + 1)
  if (!Number.isFinite(height) || b64.length === 0) throw new Error('图片压不出来')
  const value = { b64, height }
  if (photoCache.size > 40) photoCache.clear()
  photoCache.set(key, value)
  return value
}

function blockToNode(block) {
  if (block === null || typeof block !== 'object') return null
  const type = asText(block.type, 24)

  switch (type) {
    case 'text':
    case 'note':
    case 'heading': {
      const style = block.style !== null && typeof block.style === 'object' ? block.style : {}
      const size = type === 'heading' ? 'subtitle' : (block.size ?? style.size)
      const weight = type === 'heading' ? 'semibold' : (block.weight ?? style.weight)
      const color = /^(#|accent$)/.test(String(block.color ?? style.color ?? '')) || NAMED_COLORS.has(block.color ?? style.color) ? (block.color ?? style.color) : undefined
      return textNode(block.text, { size, weight, color })
    }
    case 'quote': {
      return textNode(block.text, { italic: true, muted: true })
    }
    case 'callout': {
      const text = asText(block.text)
      if (text === '') return null
      const node = { type: 'callout', text }
      const tone = toneOf(block.tone)
      if (tone !== undefined) node.tone = tone
      return node
    }
    case 'metric': {
      const label = labelNode(block.label)
      if (label === '') return null
      const node = { type: 'metric', label, value: asText(block.value, 200) }
      const tone = toneOf(block.tone)
      if (tone !== undefined) node.tone = tone
      if (typeof block.caption === 'string' && block.caption !== '') node.caption = asText(block.caption, 200)
      if (Array.isArray(block.trend)) {
        const trend = block.trend.slice(0, 30).map((v) => (v === null ? null : asNumber(v))).filter((v) => v === null || v !== undefined)
        if (trend.length >= 2) node.trend = trend
      }
      return node
    }
    case 'metrics': {
      if (!Array.isArray(block.items)) return null
      const children = block.items.slice(0, 4).map((item) => blockToNode({ ...item, type: 'metric' })).filter(Boolean)
      return children.length === 0 ? null : { type: 'row', children }
    }
    case 'table': {
      const columns = stringList(block.columns, 8)
      const rows = Array.isArray(block.rows)
        ? block.rows.slice(0, 20).map((row) => (Array.isArray(row) ? row.slice(0, columns.length).map((cell) => asText(cell, 200)) : []))
        : []
      if (columns.length === 0 || rows.length === 0) return null
      return { type: 'table', columns, rows }
    }
    case 'keyValue': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 12)
        .map((item) =>
          Array.isArray(item)
            ? [asText(item[0], 200), asText(item[1], 200)]
            : [asText(item?.label, 200), asText(item?.value, 200)],
        )
        .filter(([k]) => k !== '')
      return items.length === 0 ? null : { type: 'keyValue', items }
    }
    case 'list': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 20)
        .map((item) => {
          if (typeof item === 'string') return { title: asText(item, 200) }
          if (item === null || typeof item !== 'object') return null
          const title = labelNode(item.title)
          if (title === '') return null
          const entry = { title }
          if (item.subtitle) entry.subtitle = asText(item.subtitle, 200)
          if (item.trailing) entry.trailing = asText(item.trailing, 200)
          const tone = toneOf(item.tone)
          if (tone !== undefined) entry.tone = tone
          return entry
        })
        .filter(Boolean)
      return items.length === 0 ? null : { type: 'list', items }
    }
    case 'chart': {
      if (!Array.isArray(block.categories) || !Array.isArray(block.series)) return null
      const categories = block.categories.slice(0, 60).map((c) => asText(c, 80))
      const series = block.series
        .slice(0, 6)
        .map((s) => {
          if (!s || !Array.isArray(s.values)) return null
          const values = s.values.slice(0, categories.length).map((v) => asNumber(v) ?? 0)
          const entry = { values }
          if (s.name) entry.name = asText(s.name, 80)
          return entry
        })
        .filter(Boolean)
      if (categories.length === 0 || series.length === 0) return null
      const node = { type: 'chart', categories, series }
      const kind = CHART_KINDS.has(block.kind) ? block.kind : 'bar'
      node.kind = kind
      if (block.unit) node.unit = asText(block.unit, 40)
      if (block.caption) node.caption = asText(block.caption, 200)
      return node
    }
    case 'progress': {
      const value = asNumber(block.value)
      if (value === undefined) return null
      const node = { type: 'progress', value }
      if (block.label) node.label = asText(block.label, 200)
      if (block.caption) node.caption = asText(block.caption, 200)
      const tone = toneOf(block.tone)
      if (tone !== undefined) node.tone = tone
      return node
    }
    case 'steps': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 8)
        .map((item) => {
          const label = asText(item?.label, 200)
          if (label === '') return null
          const entry = { label, status: STEP_STATUS.has(item?.status) ? item.status : 'todo' }
          if (item?.detail) entry.detail = asText(item.detail, 200)
          return entry
        })
        .filter(Boolean)
      return items.length === 0 ? null : { type: 'steps', items }
    }
    case 'compare': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 4)
        .map((item) => {
          const title = asText(item?.title, 200)
          if (title === '') return null
          const rows = Array.isArray(item.rows)
            ? item.rows.slice(0, 8).map((row) => (Array.isArray(row) ? [asText(row[0], 200), asText(row[1], 200)] : [asText(row, 200), '']))
            : []
          const entry = { title, rows }
          if (item.badge) entry.badge = asText(item.badge, 40)
          return entry
        })
        .filter(Boolean)
      return items.length === 0 ? null : { type: 'compare', items }
    }
    case 'timeline': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 12)
        .map((item) => {
          const label = asText(item?.label ?? item?.title, 200)
          if (label === '') return null
          const children = []
          if (item?.detail) children.push({ type: 'text', text: asText(item.detail, 200), tone: 'muted' })
          else if (item?.text) children.push({ type: 'text', text: asText(item.text, 200), tone: 'muted' })
          return { label, children }
        })
        .filter(Boolean)
      return items.length === 0 ? null : { type: 'timeline', items }
    }
    case 'tags': {
      if (!Array.isArray(block.items)) return null
      const children = block.items
        .slice(0, 8)
        .map((item) => {
          if (typeof item === 'string') return { type: 'badge', text: asText(item, 40) }
          const text = asText(item?.text ?? item?.label, 40)
          if (text === '') return null
          const node = { type: 'badge', text }
          const tone = toneOf(item?.tone)
          if (tone !== undefined) node.tone = tone
          return node
        })
        .filter(Boolean)
      return children.length === 0 ? null : { type: 'row', children }
    }
    case 'code': {
      const code = asText(block.code ?? block.text, 8000)
      if (code === '') return null
      const node = { type: 'codeBlock', code }
      if (block.language) node.language = asText(block.language, 32)
      return node
    }
    case 'diff': {
      const code = asText(block.code ?? block.text, 8000)
      return code === '' ? null : { type: 'codeBlock', code, language: 'diff' }
    }
    case 'divider': {
      return { type: 'divider' }
    }
    case 'kanban': {
      if (!Array.isArray(block.columns)) return null
      const columns = block.columns.slice(0, 4).map((column) => {
        const title = asText(column?.title, 40)
        const items = Array.isArray(column?.items) ? column.items.slice(0, 10).map((item) => asText(item, 120)).filter(Boolean) : []
        const children = []
        if (title !== '') children.push({ type: 'text', text: title, style: { weight: 'semibold' } })
        if (items.length > 0) children.push({ type: 'list', items: items.map((item) => ({ title: item })) })
        return { type: 'stack', children }
      })
      return columns.length === 0 ? null : { type: 'grid', columns: Math.min(columns.length, 2), children: columns }
    }
    case 'photo': {
      if (typeof block.src !== 'string') return null
      let width = asNumber(block.width) ?? 300
      let quality = asNumber(block.quality) ?? 45
      let out = inlinePhoto(block.src, width, quality)
      while (out.b64.length > 6600 && (width > 120 || quality > 25)) {
        if (quality > 30) quality -= 10
        else width = Math.round(width * 0.8)
        out = inlinePhoto(block.src, width, quality)
      }
      if (out.b64.length > 6800) throw new Error('图片还是太大，换个更小的图')
      const node = { type: 'image', src: 'data:image/jpeg;base64,' + out.b64, aspect: 1 }
      if (block.alt) node.alt = asText(block.alt, 200)
      if (block.caption) node.caption = asText(block.caption, 200)
      return node
    }
    case 'image': {
      const src = asText(block.src, 70000)
      const isData = /^data:image\/(png|jpeg|webp|gif);base64,/.test(src)
      const isAsset = /^asset:[A-Za-z0-9_~-][A-Za-z0-9._~-]*(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*\.(png|jpg|jpeg|webp|gif)$/i.test(src)
      if (!isData && !isAsset) return null
      const node = { type: 'image', src }
      if (block.alt) node.alt = asText(block.alt, 200)
      if (block.caption) node.caption = asText(block.caption, 200)
      const aspect = asNumber(block.aspect)
      if (aspect !== undefined && aspect >= 0.25 && aspect <= 4) node.aspect = aspect
      return node
    }
    case 'pie': {
      if (!Array.isArray(block.items)) return null
      const items = block.items
        .slice(0, 8)
        .map((item) => ({
          label: asText(item?.label ?? item?.name, 40),
          value: asNumber(item?.value ?? item?.percent) ?? 0,
          color: /^#[0-9a-fA-F]{6}$/.test(String(item?.color ?? '')) ? String(item.color) : undefined,
        }))
        .filter((item) => item.value > 0)
      if (items.length === 0) return null
      return { type: 'image', src: renderPie(items), alt: asText(block.alt ?? '饼图', 200) }
    }
    default:
      return null
  }
}

function buildView(blocks, title) {
  if (!Array.isArray(blocks)) throw new Error('blocks 必须是数组')
  const picked = blocks.slice(0, MAX_BLOCKS)
  const children = []
  let nodes = 1
  for (const block of picked) {
    const node = blockToNode(block)
    if (node === null) continue
    const count = countNodes(node)
    if (nodes + count > MAX_NODES) break
    children.push(node)
    nodes += count
  }
  if (children.length === 0) throw new Error('没有可渲染的内容块，检查每块的 type 和字段')
  const view = { v: 2, type: 'stack', children }
  if (typeof title === 'string' && title !== '') view.title = asText(title, 80)
  if (JSON.stringify(view).length > MAX_CARD_BYTES) throw new Error('卡片内容太多，减少块数或表格行数')
  return view
}

function countNodes(node) {
  if (node === null || typeof node !== 'object') return 0
  let total = 1
  if (Array.isArray(node.children)) for (const child of node.children) total += countNodes(child)
  return total
}

const TOOL = {
  name: 'dsh_cards',
  description:
    '把结构化内容渲染成对话里的原生卡片，代替大段 Markdown。适合：对比、指标、数据走势、占比（实心饼图）、步骤、时间线、清单、看板。一次调用渲染一张卡片；卡片内容不要再用正文重复一遍。卡内图片受 8 KiB 限制；清晰大图请放进会话工作区，用 Markdown 图片写在正文里。饼图和 photo 块需要本机 python3 + Pillow，缺了会给出提示，不影响其它块。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['blocks'],
    properties: {
      title: { type: 'string', description: '卡片标题，可省略' },
      blocks: {
        type: 'array',
        description:
          '内容块，1–12 个。每块 type 取 text、heading、quote、callout、metric、metrics、table、keyValue、list、chart、pie、photo（src 写 asset:名字.jpg，自动压缩内嵌）、image（src 用 asset: 或 data:image/...）、progress、steps、compare、timeline、tags、code、diff、divider、kanban 之一，其余字段按类型给。',
        items: {
          type: 'object',
          additionalProperties: true,
          required: ['type'],
          properties: { type: { type: 'string', description: '内容块类型' } },
        },
      },
    },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok'],
      properties: {
        ok: { type: 'boolean' },
        card: { type: 'object', additionalProperties: true },
      },
    },
    render: () => [{ type: 'text', text: '已把内容渲染成卡片。' }],
    presentationMeta: (_args, value) => {
      try {
        return value && value.card ? { 'dsh-go/view': value.card } : undefined
      } catch {
        return undefined
      }
    },
  },
  async execute(args) {
    const view = buildView(args?.blocks, args?.title)
    return { ok: true, card: view }
  },
}

const DEMO_BLOCKS = [
  { type: 'text', text: '助手可以直接用卡片回答，而不是堆一大段 Markdown。', tone: 'muted' },
  {
    type: 'metrics',
    items: [
      { label: '本周会话', value: '42', tone: 'info' },
      { label: '用掉 token', value: '318k' },
      { label: '平均回合', value: '6.2s', tone: 'good' },
    ],
  },
  {
    type: 'chart',
    kind: 'line',
    categories: ['周一', '周二', '周三', '周四', '周五'],
    series: [{ name: '会话数', values: [6, 8, 5, 11, 12] }],
    unit: '个',
  },
  {
    type: 'table',
    columns: ['块', '用途'],
    rows: [
      ['metric', '关键数字'],
      ['chart', '走势 / 对比'],
      ['timeline', '过程与版本'],
      ['tags', '标签与状态'],
    ],
  },
  {
    type: 'timeline',
    items: [
      { label: '识别问题', detail: '先判断答案是不是适合卡片' },
      { label: '挑块', detail: '指标、表格、图表按内容选' },
      { label: '渲染', detail: 'render_cards 输出成原生视图' },
    ],
  },
  { type: 'tags', items: [{ text: '指标', tone: 'info' }, { text: '表格' }, { text: '图表', tone: 'good' }, { text: '时间线' }] },
]

export function apply(ctx) {
  ctx.inject(['tools'], (ctx) => {
    ctx.tools.register(TOOL)
  })

  ctx.inject(['dshGo'], (ctx) => {
    ctx.dshGo.panel('cards', {
      view() {
        try {
          const demo = buildView(DEMO_BLOCKS, '卡片工坊')
          demo.children.push({
            type: 'actions',
            items: [
              { label: '复制提示词', action: 'prompt', style: 'primary', icon: 'copy' },
              { label: '复制模板', action: 'template', icon: 'code' },
            ],
          })
          return demo
        } catch {
          return { v: 2, type: 'emptyState', title: '卡片工坊', message: '视图没加载出来' }
        }
      },
      actions: {
        prompt: () => ({ copy: PROMPT, toast: '已复制提示词' }),
        template: () => ({ copy: TEMPLATE, toast: '已复制 JSON 模板' }),
      },
    })
  })
}
