# 钢筋下料 · Rebar Cut

**打开 / Open: https://look67878.github.io/rebar-cut-app/**

每行写"直径 长度 根数"，或直接粘贴 Excel、微信里的料单，算出用 9 米和 12 米定尺钢筋怎么截最省料。计算在手机上完成，料单不会上传。

- **安装**：安卓用 Chrome 打开，点菜单里的"添加到主屏幕"或"安装应用"；iPhone 用 Safari 打开，点"分享 → 添加到主屏幕"。
- **离线**：联网打开一次，以后没网也能用。
- **长度**：填毫米（2350）；带小数点且小于 100 的按米算（2.35）。
- **导入 Excel**：能读钢筋翻样软件导出的配料表（xls、xlsx），可以按弯曲调整值扣减下料。文件只在手机上处理，不会上传。
- **下料单**：导入配料表后，能出带简图的下料单，可以打印。
- **直径**：不同直径、不同级别分开计算。
- 只有证明了没有更省的截法才显示"最省"，否则显示离理论下限差多少。

下料前请核对一遍长度和根数。

读表用 [SheetJS](https://sheetjs.com)（Apache-2.0，见 `vendor/LICENSE-xlsx.txt`）。

---

A phone web app that finds the least-waste way to cut a list of rebar lengths from 9 m and 12 m stock. It runs entirely on the phone and works offline.
