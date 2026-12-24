# 未引用代码和样式巡检

安装锁定的开发依赖后运行：

    npm run audit:unused
    npm run audit:unused:code
    npm run audit:unused:css

第一条命令在 **.tmp/audit-unused/** 生成候选清单 **knip.json**、**purgecss.json**，另附 **browser-entry-roots.json**，区分页面加载入口和仅从离线注册表额外发现的入口。后者可能在普通 import 中使用，不是删除名单。候选本身不使命令失败；工具、配置或报告格式出错才会失败。GitHub Actions 的 **Unused code and CSS audit** 会在集成分支推送、相关 Pull Request 或手动触发时运行，将清单保留为构建产物。不会运行浏览器全量回归，也不会生成或发布新的应用版本。

- [Knip](https://knip.dev/) 扫描 JS/TS 文件、命名导出和类型；覆盖浏览器页面脚本、动态加载配置和 Service Worker 等非普通 import 入口。不要把 window 全局协作或动态读取带来的候选直接等同死代码。未另装 ts-prune，避免重复扫描。
- [PurgeCSS](https://purgecss.com/) 逐文件报告静态未匹配选择器和需要运行时复验的选择器，并另列未注册进样式构建的源文件。动画名、字体、CSS 变量和动态状态不会被自动移除。样式扫描不使用原型、测试或生成文件来充当生产引用。

清理以模块为单位。先核查命中来源、动态类名和二级弹窗，再对照 Tide 设计和手机、平板运行结果。仅在移走真实依赖并通过回归后，才从源文件、打包清单或离线预缓存中移除旧规则。这个巡检命令本身不会改写或删除任何源码。
