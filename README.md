# Yande.re&Danbooru 增强


面向 Yande.re、Konachan、Danbooru 的浏览增强脚本。

### 安装
[![Install](https://img.shields.io/badge/Install-Userscript-blue?style=for-the-badge&logo=tampermonkey)](https://github.com/HloYemi/Yandre-DanBooru-/raw/refs/heads/main/Yande.re%20&%20Danbooru%20Plus%20Max.user.js)

### 功能特性
- **瀑布流浏览**：多列布局、懒加载、独立浏览窗口。
- **高清预览**：低清预览渐进替换高清图，支持轻度模糊控制。
- **悬停预览**：见画廊。
- **图片下载**：支持大图与原图下载，提供状态反馈。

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
年龄分级，点击原生分级/年龄分级可切换分级套。
<img width="714" height="50" alt="屏幕截图(593)" src="https://github.com/user-attachments/assets/fbfbcfcc-bf7b-454d-99cd-511f8839f1c8" />

<img width="612" height="51" alt="屏幕截图(594)" src="https://github.com/user-attachments/assets/906e36d6-89d7-4f80-b9f4-ebbfd6679aa4" />

悬停预览浮窗：
<img width="619" height="608" alt="屏幕截图(595)" src="https://github.com/user-attachments/assets/e1ac2575-c0bf-4b0f-84c4-10af8e4010b9" />


Yande.re瀑布流模式：
<img width="1908" height="729" alt="屏幕截图(592)" src="https://github.com/user-attachments/assets/ec9adea9-fefa-468d-9974-fb093b58aaac" />

<img width="1856" height="902" alt="屏幕截图(589)" src="https://github.com/user-attachments/assets/18370f46-7571-4ed4-9295-0b2a04afdeba" />

Danbooru瀑布流模式：
<img width="1767" height="824" alt="屏幕截图(591)" src="https://github.com/user-attachments/assets/792ffb27-c537-4e3a-8d43-2bcc50b989ab" />

### 参考与鸣谢
- [@zhzwz](https://github.com/zhzwz/yande-re-chinese-patch)
- [@Reginae Singtiu](https://sleazyfork.org/zh-CN/scripts/584749-yande%E7%80%91%E5%B8%83%E6%B5%81%E5%A2%9E%E5%BC%BA%E8%84%9A%E6%9C%AC)

(停止开发，暂无灵感。)
