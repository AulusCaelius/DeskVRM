# DeskVRM

[![Release](https://img.shields.io/github/v/release/AulusCaelius/DeskVRM?label=Release&color=ff7ba9)](https://github.com/AulusCaelius/DeskVRM/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-macOS%2013%2B%20%7C%20Windows%2010%2F11-3b82f6)](https://github.com/AulusCaelius/DeskVRM/releases/latest)
[![License](https://img.shields.io/github/license/AulusCaelius/DeskVRM?color=22c55e)](LICENSE)

轻量、原生、透明悬浮的跨平台 **3D / VRM 桌面模型展台**。  
macOS 基于 **Objective-C（AppKit + WKWebView）**、Windows 基于 **C++17（Win32 + WebView2）**，前端共享 **Three.js + `@pixiv/three-vrm`** 渲染管线。  
零后台服务、零本地端口占用、零内置版权资产（macOS 产物约 **2.5 MB**），开箱即用。

---

## 下载与安装

| 平台 | 安装包 | 直链下载 | 系统要求 |
| :--- | :--- | :--- | :--- |
| **macOS** | `DeskVRM-macOS.dmg` | [下载 macOS 安装包 (.dmg)](https://github.com/AulusCaelius/DeskVRM/releases/latest/download/DeskVRM-macOS.dmg) | macOS 13.0+（Apple Silicon / Intel） |
| **Windows** | `DeskVRM-win64.zip` | [下载 Windows 便携版 (.zip)](https://github.com/AulusCaelius/DeskVRM/releases/latest/download/DeskVRM-win64.zip) | Windows 10 / 11 x64（需 Edge WebView2 运行时） |

> 查看所有历史版本与更新日志：[GitHub Releases](https://github.com/AulusCaelius/DeskVRM/releases)

### 首次运行说明

- **macOS**：打开 `.dmg` 后将 `DeskVRM.app` 拖入 `/Applications`。若系统提示「已损坏」或「无法验证开发者」（因未购买 Apple 开发者公证签名），在终端执行一次放行命令即可：
  ```bash
  xattr -cr /Applications/DeskVRM.app
  ```
- **Windows**：解压 `DeskVRM-win64.zip` 到任意目录，双击 `DeskVRM.exe` 即可运行（Windows 11 默认自带 WebView2；模型与设置保存在 `%APPDATA%\DeskVRM\`）。

---

## 核心特性

- **多格式 3D 模型与动作支持**：
  - **VRM 0.x / 1.0（一等公民）**：原生支持 `MToon` 卡通渲染、`VRMC_springBone` 物理骨骼、标准情绪表情、自然双眨眼与鼠标视线跟随；若模型包携带自定义 NPR 着色器与物理侧车参数，自动启用增强渲染与防穿模物理。
  - **通用 GLB / glTF**：保留原生 PBR 材质与内置动画循环，自动归一化比例并探测常见面部 Morph Key。
  - **`.vrmpack` 多服装角色包**：标准 ZIP 归档封装多套服装、四语名称、专属物理与表情映射。
  - **`.vrma` 标准人形动作**：支持跨骨架 Humanoid 动作重定向，导入即可在任意 VRM 角色上试播与互动。
- **开箱空库引导与轻量化交互**：
  - 首次启动（本地尚无模型时）自动弹出「模型库」引导拖放导入；若未导入直接关闭引导窗口则自动退出应用。
  - macOS 同时在 Dock 栏、`Cmd+Tab` 与顶部菜单栏常驻；Windows 在系统托盘常驻。
- **原生透明悬浮窗与像素级穿透**：无边框置顶悬浮窗（macOS 支持跨全屏与所有桌面空间），每帧 3×3 Alpha 采样实现透明背景精准鼠标穿透。
- **拖窗物理惯性飘起**：左键拖动桌面角色时实时向物理引擎注入惯性风场，头发、裙摆与丝带顺势飘动。
- **极简「模型库」双标签管理（模型 | 动作）**：
  - 拖放 `.vrm` / `.glb` / `.vrmpack` / `.vrma` 到桌面角色或模型库窗口即可自动入库并生成缩略图；
  - 自动展示 VRM 原生作者与许可协议信息；
  - 动作页支持按情绪/关键词筛选、点击在桌面实时试播、单条或批量删除（全项删除均带原生确认弹窗）。
- **四语自动跟随系统**：原生界面与 Web UI 自动适配简体中文、繁体中文、日语、英语。

---

## 支持格式

| 格式 | 用途 | 说明 |
| :--- | :--- | :--- |
| `.vrm` | 3D 角色（VRM 0.x / 1.0） | 推荐格式，原生支持表情、物理与 `.vrma` 动作重定向 |
| `.glb` | 通用 3D 模型 / 动画 | 支持自带动画或静态模型展示，也可作为动作导入 |
| `.vrmpack` | 多服装角色扩展包 | ZIP 归档，支持多服装切换、物理侧车与四语元数据 |
| `.vrma` | VRM Animation 1.0 动作 | 支持互动动作与待机循环，跨 VRM 骨架通用 |

---

## 交互手势

| 操作 | 效果 |
| :--- | :--- |
| **左键轻点角色** | 触发互动（播放动作 / 表情反应 / 轻弹跳） |
| **左键拖动角色** | 自由移动角色在屏幕上的位置（带动头发/裙摆飘起） |
| **滚轮 / 触控板滚动** | 等比放大 / 缩小窗口 |
| **`Option`（macOS） / `Alt`（Windows）+ 左键拖动** | 水平旋转模型朝向 |
| **右键角色 / 托盘图标** | 呼出极简 7 项菜单（模型库、轻点互动、置顶、穿透锁定、重置视角、隐藏/显示、退出） |

---

## `.vrmpack` 多服装角色包规范

`.vrmpack` 为标准 ZIP 归档文件（仅修改后缀以便拖放识别），结构如下：

```text
character.vrmpack (ZIP)
├── manifest.json
├── preview.png          # 可选封面缩略图
├── outfits/
│   ├── casual.vrm
│   └── stage.vrm
└── physics/             # 可选物理侧车
    └── stage.json
```

`manifest.json` 示例：

```json
{
  "schemaVersion": 2,
  "id": "aria",
  "names": { "zh-Hans": "Aria", "ja": "アリア", "en": "Aria" },
  "license": { "authors": ["Creator"], "licenseName": "CC0 1.0" },
  "outfits": [
    {
      "id": "casual",
      "category": "casl",
      "names": { "zh-Hans": "常服", "en": "Casual" },
      "file": "outfits/casual.vrm",
      "format": "vrm"
    }
  ]
}
```

---

## 本地构建与开发

### macOS（13.0+）
仅需 macOS CommandLineTools（`clang`），不依赖 Xcode 工程或 `swiftc`：

```bash
bash Scripts/build_app.sh
open dist/DeskVRM.app
```

### Windows（10 / 11 x64）
需要 Visual Studio 2022（C++ 桌面开发）与 CMake，PowerShell 执行：

```powershell
.\Scripts\build_win.ps1
```
产物位于 `dist/DeskVRM-win64.zip`。

---

## 项目结构

```text
DeskVRM/
├── Sources/
│   ├── DeskVRM/                     # macOS Objective-C 原生壳
│   │   ├── main.m
│   │   ├── AppDelegate.h / .m
│   │   ├── AssetSchemeHandler.h/.m  # deskvrm:// 自定义协议
│   │   ├── StageState.h / .m
│   │   ├── StageWindowController.h/.m
│   │   ├── LibraryWindowController.h/.m
│   │   └── UserLibraryManager.h/.m
│   └── DeskVRM_Win/                 # Windows C++17 Win32 + WebView2 原生壳
│       ├── CMakeLists.txt
│       ├── main.cpp
│       ├── StateStore.h / .cpp
│       ├── UserLibraryManager.h/.cpp
│       ├── WebResourceRouter.h/.cpp # https://app.deskvrm.local/ 虚拟路由
│       ├── StageWindow.h / .cpp
│       └── LibraryWindow.h / .cpp
├── Web/
│   ├── bridge.js                    # macOS / Windows 跨端消息桥
│   ├── stage.html / stage.js        # 舞台主渲染循环与动作调度
│   ├── avatar_adapter.js            # VRM / GLB / CustomNPR 统一适配器
│   ├── npr_toon_shader.js           # NPR 卡通着色器与描边管线
│   ├── spring_physics.js            # 实时骨骼弹簧物理与防穿模求解器
│   ├── library.html / .css / .js    # 模型库前端界面
│   ├── i18n.js                      # 四语前端本地化
│   └── vendor/                      # 离线 Three.js & @pixiv/three-vrm
├── Resources/                       # en / zh-Hans / zh-Hant / ja 本地化
├── Scripts/
│   ├── build_app.sh                 # macOS 编译、图标、打包与 ad-hoc 签名
│   └── build_win.ps1                # Windows 编译与绿色便携版打包
└── .github/workflows/build.yml      # 标签发版（v*）双端自动构建与 Release
```

---

## 开源许可与版权说明

- **DeskVRM** 基于 [MIT License](LICENSE) 开源，仅作为本地 3D 模型渲染、管理与桌面展示引擎，不包含任何第三方商业角色、服装或动作资产。用户自行导入的第三方模型与动作，请遵守原模型创作者的许可协议与使用条款。
- 内置离线依赖：Three.js（MIT License）、`@pixiv/three-vrm` & `@pixiv/three-vrm-animation`（MIT License）。
