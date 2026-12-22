# 图片，也能成为主题

## 灵感地图 ![灵感地图插画](assets/atlas-example.svg)

- 列表里内嵌图片 ![指南针](assets/atlas-badge.svg) 也能显示
- 图片只是 Markdown 引用，不会改写源文件

## 图片作为子主题

![分支插画](assets/atlas-example.svg)

## 写法备忘

- 相对路径按当前 Markdown 文件所在目录解析
- 路径有空格时可用尖括号包住地址，或把空格写成 `%20`
- 支持 HTTP(S) 图片，本地图片从当前工作区读取
- 找不到或不允许的地址只显示 alt 文本，不影响其他主题
