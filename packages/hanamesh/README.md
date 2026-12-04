# @hanamesh/hanamesh

当前 DSH 桌面套件使用独立的 Core、Usage、Market 和 Theme 插件。安装与启用请参见 [Core README](https://github.com/yzsnstotz/hanamesh-core#readme)。本目录的 `package.json`、`cordis.patch.yml` 和 `release.json` 是历史聚合发布记录。

如需构建新的聚合候选，`build.mjs` 以本仓的 Core 套件声明确定成员。为每个成员提供对应的精确 npm 版本，并指定新归档版本和绝对输出目录。本版参数为 `--version`、`--core`、`--usage`、`--market`、`--theme` 和 `--output`。生成器核对 Core 归档内的声明、成员版本、patch 及 DSH peer，`release.json` 记录实际输入的 SHA-256。Core 的运行时套件声明为通过检查的聚合升级给出精确安装定义。

## 客户端插件同步发版

每次发布客户端插件版本，同一批次发布 DSH 套件和 Claude Code／Codex 的 HanaMesh 插件。发版单记下三种安装目标的版本、对应源提交和制品摘要。先核客户端组件的公开 npm 版本和完整性，再由固定输入构建套件和两种 Agent 插件共用的市场载荷。

套件发布后核公开 npm 版本和制品字节，并在隔离 DSH 通过「插件 → 添加插件 → 从 npm 安装」检查实际依赖和四个标签。Claude Code 和 Codex 分别按网站教程添加市场并安装，在隔离配置中核插件版本和 `hanamesh_status`。三个入口都要留下安装读回。
