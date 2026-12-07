# 赛车周末看板 · Race Weekend Dashboard

在 Obsidian 里查看 Formula 1 赛历、排位和冲刺赛成绩、正赛结果，以及车手与车队积分。可以切换赛季、分站和车手，在图表中比较积分和走势。

## 安装与更新

1. 从 [GitHub Releases](https://github.com/FrankLaurance/obsidian-race-weekend-dashboard/releases/latest) 下载 `race-weekend-starter-*.zip` 并解压。
2. 在 Obsidian 的库管理器选「打开文件夹作为库」，选择解压出的 `Race Weekend Starter` 文件夹。请保留其中的隐藏 `.obsidian` 文件夹。
3. 在此库的「设置 → 第三方插件」中启用「Race Weekend Dashboard」，再打开 `Race Weekend/赛车周末看板.md`，也可点击左栏的旗帜图标。
4. 点击看板的「更新数据」获取实际赛事数据。示例库中的虚构比赛会标明是演示数据，方便离线体验。

默认数据地址由本项目的 GitHub Actions 更新。首次打开后可自动检查，也可以在插件设置里关闭自动检查、换成自己的 HTTPS 快照地址，或切换到本地模式。看板会显示最近成功更新的时间，断网时仍能读已有数据。数据更新只写库里的 `Race Weekend/data/dashboard.json`，观赛笔记可以另存为库中的 Markdown。

默认更新无需 ChatGPT、API Key、Python 或 GitHub 账号。数据随上游公布和定时任务更新，场次时间按北京时间显示。此版本提供赛事核心数据，新闻翻译、赛道图和逐圈遥测尚未纳入公开版。

### 安装到现有库

将示例库中的 `.obsidian/plugins/race-weekend-dashboard/` 复制到目标库的插件目录，重启 Obsidian 并启用插件。左栏旗帜可打开看板，也可从命令面板运行「打开赛车周末看板」。从其他设备复制插件后，按该设备的 Obsidian 设置启用它。

## 自行获取数据

在插件设置中启用本地模式，从仓库根目录运行以下命令。脚本使用 Python 3.8 或更新版本的标准库。在 Windows 上可将 `python3` 换成 `py -3`。

```sh
python3 scripts/sync.py --vault "/path/to/your/vault"
python3 scripts/sync.py --vault "/path/to/your/vault" --seasons 2024-2026
```

不指定赛季时更新当季，并保留已缓存的历史赛季。也可用 `--output dashboard.json` 生成单独的快照。若希望定时刷新，可以把第一条命令交给系统计划任务。

### 自行托管快照

Fork 此仓库并启用 Actions，运行「更新公开赛事数据」时可手动生成或刷新快照。成功后，`data` 分支上的 `dashboard.json` 是客户端要填的快照 URL。

```text
https://raw.githubusercontent.com/<用户名>/obsidian-race-weekend-dashboard/data/dashboard.json
```

Fork 的定时任务默认关闭，可在 Actions 页面启用。手动刷新可用来检查配置。默认请求的赛季和快照格式以 [同步脚本](scripts/sync.py) 为准。

## 数据来源与许可

赛事数据来自 [Jolpica F1 API](https://github.com/jolpica/jolpica-f1)。经整理的赛事快照沿用上游 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可，详见 [API 使用条款](https://github.com/jolpica/jolpica-f1/blob/main/TERMS.md)。代码使用 [MIT 许可](LICENSE)。这是由车迷维护的非官方项目。

## 本地检查与打包

```sh
node --test tests/plugin.test.cjs
python3 -m unittest discover -s tests
python3 scripts/package.py --version v0.1.0
```
