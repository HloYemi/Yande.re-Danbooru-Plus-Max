# Yande.re&Danbooru 增强


面向 Yande.re、Konachan、Danbooru 的浏览增强脚本。

### 安装
[![Install](https://img.shields.io/badge/Install-Userscript-blue?style=for-the-badge&logo=tampermonkey)](https://github.com/HloYemi/Yandre-DanBooru-/raw/refs/heads/main/Yandre%26DanBooru%20%E5%A2%9E%E5%BC%BA-3.1.0.user.js)

### 功能特性
- **瀑布流浏览**：多列布局、懒加载、独立浏览窗口。
- **高清预览**：低清预览渐进替换高清图，支持轻度模糊控制。
- **灯箱交互**：滚轮缩放、鼠标拖动平移。
- **图片下载**：支持大图与原图下载，提供状态反馈。
- **智能命名**：自动识别作品 ID、画师及标签，生成规范文件名。
- **Danbooru 增强**：支持作品列表、详情页、IQDB 相似图的下载与瀑布流浏览。
- **界面优化**：统一暗色风格，简洁紧凑。

### 支持站点
- Yande.re
- Konachan
- Danbooru

## 内容分级与过滤

瀑布流工具栏提供 **年龄分级（SFW / NSFW）** 与 **原生分级（G / S / Q / E）** 两种过滤模式，点击胶囊条左侧模式按钮即可切换；按钮间不设分隔线，通过不同深浅强度的主题色阶梯区分，并自动适配当前站点主色（Yande.re / Konachan 为粉色系，Danbooru 为蓝色系）。

| 分类维度 | 按钮 / 标签 | Yande.re / Konachan 原生 `rating` | Danbooru 原生 `rating` | 默认状态与说明 |
| :--- | :--- | :--- | :--- | :--- |
| **年龄分级** | `SFW` | `s`（Safe） | `g`（General） | 相对常规/安全内容，默认开启 |
| **年龄分级** | `NSFW` | `q`、`e` | `s`、`q`、`e` | 含敏感、可疑或露骨/成人向内容，默认开启 |
| **原生分级** | `G` | — | `g`（General） | 仅 Danbooru 提供，一般向内容，默认开启 |
| **原生分级** | `S` | `s`（Safe） | `s`（Sensitive） | Yande/Kona 为常规分级；Danbooru 为敏感分级，默认开启 |
| **原生分级** | `Q` | `q`（Questionable） | `q`（Questionable） | 边界/可疑内容 |
| **原生分级** | `E` | `e`（Explicit） | `e`（Explicit） | 明确/露骨内容 |

<details>
<summary>查看详细过滤规则与本地存储说明</summary>

* **非允许分级占位**：当某张卡片所属分级处于未勾选状态时，不会加载原预览图，而是显示对应分级字母占位块（如 `S`、`Q`、`E`、`G`），避免误浏览。
* **模式与状态持久化**：分级模式、各分级开关状态及列数、模糊加载、预览倍数等偏好均保存在 `localStorage` 中，刷新页面或重新打开后自动恢复。
* **无分隔线色阶**：分级胶囊条采用连续排列方式，依靠主题色深浅阶梯与选中态高亮表达层级，减少视觉分割线带来的多余噪音。

</details>

### 画廊
Yande.re瀑布流模式：
<img width="1856" height="902" alt="屏幕截图(589)" src="https://github.com/user-attachments/assets/18370f46-7571-4ed4-9295-0b2a04afdeba" />

Danbooru瀑布流模式：
<img width="1767" height="824" alt="屏幕截图(591)" src="https://github.com/user-attachments/assets/792ffb27-c537-4e3a-8d43-2bcc50b989ab" />

### 参考与鸣谢
- [@zhzwz](https://github.com/zhzwz/yande-re-chinese-patch)
- [@Reginae Singtiu](https://sleazyfork.org/zh-CN/scripts/584749-yande%E7%80%91%E5%B8%83%E6%B5%81%E5%A2%9E%E5%BC%BA%E8%84%9A%E6%9C%AC)

(仍在开发中，由GPT倾力制作。:] )
