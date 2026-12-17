# 禅道插件（dsh-plugin-zentao）

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）里查看和处理禅道的需求、Bug、任务。

[English](#english)

![按迭代查看需求，右侧是详情](docs/screenshot-detail.png)

## 功能

- **查看**：按迭代和产品筛选需求、Bug、任务，搜索，看详情、截图和附件。
- **处理**：提需求、提 Bug（可带附件）、建任务；给 Bug 写备注、指派、解决；给任务登记工时。常用操作在列表每一条的右下角就能点。
- **发起对话**：把某一条的内容带进新对话，让 Agent 接着做。
- **润色和周报**：用 dsh 里已配置的模型润色文字，或者把一段时间的日报归纳成周报。只返回文字，不会自动写进禅道。
- **只读工具**：注册 5 个 `myco_zentao_*` 工具，Agent 可以查询产品、迭代、条目和详情，不能修改禅道。

## 要求

- dsh `0.3.0-rc.2` 或更高的 0.3.x 版本，桌面版和网页版都可以。
- dsh 所在的电脑能访问禅道。插件按禅道 21.7 的行为开发，其他版本没有逐一验证。

没有运行时依赖，也没有安装脚本，安装时不需要授权构建。

## 安装

下面几种方式任选一种，装好后点左侧的「禅道」，填写禅道地址、账号和密码登录。

**插件市场**：在 [dsh-market](https://github.com/dsh-market/dsh-market) 里搜索「禅道」或 `dsh-plugin-zentao`，点安装。

**Git 仓库**：打开 dsh 左侧的「插件」，点「添加插件」，填写：

```text
https://github.com/oschelsea/dsh-plugin-zentao
```

网页版也可以用命令安装，桌面版请在界面里安装：

```sh
dsh plugin --profile web add github:oschelsea/dsh-plugin-zentao
```

**本地文件夹**：把仓库克隆到固定的位置，在「添加插件」里填写它的完整路径。dsh 直接读取这个文件夹，移动或删除之后插件就不能用了。

**更新**：在 dsh-market 里点更新；用其他方式装的，先卸载，再重新安装，然后重启 dsh。登录信息会保留。

**重启 dsh**：桌面版点窗口的 × 只是隐藏窗口，要在托盘图标的菜单里退出，再重新打开；网页版在运行 `dsh web` 的终端里按 Ctrl+C，再重新执行。

## 截图

| 列表和详情 | 处理 Bug |
| --- | --- |
| ![列表和详情](docs/screenshot-detail.png) | ![解决 Bug](docs/screenshot-bug.png) |

## 数据和安全

- 登录信息保存在 `$DSH_HOME/myco-zentao/config.json`，没有设置 `DSH_HOME` 时是 `~/.dsh/myco-zentao/config.json`。**其中的密码是明文**，用于会话过期后自动重新登录，请不要共享这个文件。在面板里退出登录会清除密码；卸载插件不会删除这个文件。
- 插件只访问你填写的禅道地址。只有使用润色和周报时，才会把要润色的文字或你的日报发给 dsh 里配置的模型，不会发送禅道地址、账号和密码。
- 面板接口只接受本机地址（`localhost`、`127.0.0.1`、`[::1]`）打开的 dsh 页面发出的请求，其他网页不能调用；所以从局域网地址打开 dsh 时，面板不能用。
- 标签、筛选、搜索历史和周报草稿保存在 dsh 界面的本地存储里，不会上传。

也可以用环境变量填写首次登录信息，只在配置文件不存在时生效：`ZENTAO_BASE_URL`、`ZENTAO_ACCOUNT`、`ZENTAO_PASSWORD`。

## 开发

```sh
npm install
npm run build
npm test
node tests/fixtures/fake-zentao.mjs   # 启动一个假的禅道，用来调试界面
```

仓库里带着构建好的 `dist`，因为 dsh 从 Git 安装时不会构建。改了源码要重新构建，并一起提交 `dist`。

## English

A ZenTao panel for DeepSeek Harness. Browse stories, bugs and tasks by iteration and product; create stories, bugs and tasks; comment on, assign and resolve bugs; log work hours; and start a chat from any item. It can also polish text and draft a weekly report from your work logs with the model configured in dsh, and registers five read-only `myco_zentao_*` tools for the agent. The interface is in Chinese.

Requires dsh `0.3.0-rc.2` or a later 0.3.x release. To install, open **Plugins → Add plugin** and enter `https://github.com/oschelsea/dsh-plugin-zentao`. The package is prebuilt, with no runtime dependencies and no install scripts.

Your ZenTao password is stored **in plain text** in `$DSH_HOME/myco-zentao/config.json` so that the plugin can sign in again when the session expires. Signing out in the panel removes it.

## 许可证

[MIT](LICENSE)
