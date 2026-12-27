# Oh My DSH — DeepSeek Harness 的智能体编排插件

[日本語](README.md) | [English](README.en.md) | [简体中文](README.zh.md)

`oh-my-dsh` 将 [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) 的理念——由编排器把工作拆分给专业智能体，并为每个角色选择合适的模型——带到了 DeepSeek Harness（DSH）。它直接使用 DSH 标准的子智能体运行时，在主聊天中加入编排提示和 `delegate_role` 工具。界面与 Plugin Manager 元数据支持简体中文、English 和日本語。

## 安装

### 环境要求

- DeepSeek Harness `0.4.0-alpha.1` 或更高的 `0.4.x` 版本（`engines.dsh: ^0.4.0-alpha.1`），并使用 Web 配置（profile）
- 从 GitHub 安装时需要能访问 GitHub 与 npm
- 从本地检出安装时需要 `git` 和 `pnpm`（用于安装依赖）
- 已在 DSH 中配置好模型提供商的凭据（模型列表来自 DSH 的提供商目录）

### 通过 CLI 从 GitHub 安装

```sh
dsh plugin --profile web add github:IBA-HOK/oh-my-dsh
```

- 如果使用其他 profile，请把 `web` 替换成对应的名称。
- 需要固定版本时可追加提交哈希：`github:IBA-HOK/oh-my-dsh#<commit-sha>`。
- 这是一个纯 JavaScript 包，无需构建。请按照 `dsh plugin` 的输出操作；如果 DSH 已在运行，请重新启动，或在 **Plugins** 页面确认该 bundle 已启用。

### 通过 Web 界面安装

1. 打开 DSH Web，进入 **Plugins** 页面。
2. 打开 **Add plugin**。
3. 在包名输入框中填写 `github:IBA-HOK/oh-my-dsh` 或 `https://github.com/IBA-HOK/oh-my-dsh` 并安装。
4. 安装完成后点击 **Enable now**，或在插件列表中启用 **智能体编排 / Agent orchestration** bundle。
5. 重新加载页面后，即可在 **设置 → 智能体编排**（English UI: **Settings → Agent orchestration**，日本語 UI: **設定 → エージェントオーケストレーション**）看到设置页面。

### 从本地检出安装（开发用）

以链接方式安装时使用的是该检出自己的 `node_modules`，因此请先安装依赖：

```sh
git clone https://github.com/IBA-HOK/oh-my-dsh.git
cd oh-my-dsh
pnpm install
dsh plugin --profile web add .
```

如果通过 Web 界面的 **Add plugin** 填写检出的绝对路径，同样需要先执行 `pnpm install`。

### 验证安装

1. 确认输入框工具行中、在 **完全访问**（Full access）等权限控件旁边出现 **编排器**（Orchestrator）标签。
2. 打开 **设置 → 智能体编排**，按需配置模型和角色，然后点击 **保存**。
3. 新建聊天并发送请求；需要时，编排器会通过 `delegate_role` 将工作委派给专业角色。
4. 开发时可运行以下测试：

```sh
node --test test/plugin.test.mjs
```

### 更新与卸载

- 在界面的 **Plugins** 页面可以停用或卸载该 bundle。
- 使用 CLI 卸载：

```sh
dsh plugin --profile web remove @local/oh-my-dsh
```

- 更新从 GitHub 安装的副本时，先卸载，再重新执行上面的安装步骤。

## 功能

- **主聊天作为编排器**
  - 当至少有一个角色启用时，只向根聊天（普通主聊天）加入编排指导。
  - 通过 `delegate_role` 将自包含的任务委派给架构、实现、评审或研究等专业角色。
  - 子智能体不能调用 `delegate_role`，只能按照角色指示完成被分配的工作。
- **按角色选择模型和推理强度**
  - 提供 4 个角色：`architect`（设计与规划）、`implementer`（实现）、`reviewer`（评审与验证）、`researcher`（调查）。
  - 每个角色可以单独启用或禁用；模型可以继承主聊天模型，也可以指定具体的提供商／模型。
  - 推理强度只列出所选模型在提供商目录中公开的级别。
- **主聊天模型**
  - 可将设置页面中选择的模型应用到新开始的主聊天；已有聊天和恢复的聊天不会被修改。
- **图形化设置页面**
  - 在 **设置 → 智能体编排** 中新增设置页面（也可以从 Plugins 页面打开）。
  - 可以编辑并保存启用状态、委派风格、并发任务上限、主聊天模型、各角色的模型／推理强度，以及额外指示。
  - 模型选项来自 DSH 的提供商目录。设置保存在 profile 中，无需重启 DSH 即可生效。
- **输入框工具行的开关**
  - 在消息输入框的工具行中，在 **完全访问** 等权限控件旁边显示 **编排器** 标签。无需离开对话即可切换所有聊天的全局开关，并与设置页面共享同一保存值、即时同步。
  - 在较窄的输入区中会省略状态文字和标签，只保留开关滑块。
- **多语言界面**
  - 内置简体中文、English、日本語的界面字典及 Plugin Manager 元数据；其他语言回退到 English。

## 使用方法

1. 在 DSH Web 中打开 **设置 → 智能体编排**。
2. 根据需要选择主聊天模型、委派风格、并发任务数和各角色的模型，然后点击 **保存**。
3. 使用输入框工具行（**完全访问** 等权限控件旁边）中的 **编排器** 标签，无需离开对话即可切换所有聊天的全局开关。
4. 新建聊天并发送请求。编排器会在需要时通过 `delegate_role` 启动专业角色，接收完成通知并整合结果。
5. 子智能体的运行情况和结果会像普通子智能体一样记录在会话中，可以继续发送消息跟进。

设置以 DSH 的 profile 配置（volatile 字段）形式保存。禁用插件后不再提供编排提示和 `delegate_role` 工具，但配置值仍保留在 profile 中。

## 设置项

| 设置项 | 说明 |
|---|---|
| 启用智能体编排 | 关闭后移除编排提示和工具。也可以通过输入框工具行的「编排器」标签对所有聊天全局切换。 |
| 委派风格 | `balanced`（小型任务直接处理）或 `delegate`（主要通过角色进行规划、实现和评审）。 |
| 并发角色任务数 | 每个主聊天中同时保持未完成的 `delegate_role` 任务上限（1–32）。DSH 本身的子智能体容量限制仍单独生效。 |
| 主聊天模型 | 应用于新建主聊天的模型。未选择时使用 DSH 的默认模型。 |
| 各角色的启用／模型／推理强度 | 模型留空时继承主聊天的模型。 |
| 额外的编排器指示 | 追加到主聊天编排提示末尾的自由文本。 |

不能保存在启用编排的同时禁用所有角色的配置：设置页面会显示警告并阻止保存。如果不需要使用角色，请关闭编排本身。

## 限制与注意事项

- 主聊天模型只应用于启用插件后新建的根聊天；已有聊天或恢复的聊天保持原有模型。
- 模型路由会在委派时验证提供商／模型／推理强度是否可用。如果目录中存在该模型但保存的推理强度不受支持，设置页面会阻止保存并提示修改。目录中不存在的已保存模型会显示为不可用，但仍会保留，因为提供商可能仍然提供该模型。
- 并发上限只统计本插件启动的角色任务，不包含通过 DSH 内置子智能体工具启动的任务。
- 编排只是通过根聊天中的提示和工具进行协调，不会授予新的权限或沙箱能力；子智能体继续遵循 DSH 的委派策略。
- 除了保存设置之外，插件不会写入自己的文件，也不会向外部发送对话内容或凭据；模型调用通过 DSH 配置的提供商进行。
- 本仓库尚未附带许可证文件，复用条款请咨询仓库所有者。

## 包结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host 端：`Config`、编排提示、`delegate_role` 工具、主聊天模型应用。 |
| `client.js` | Client 端：设置页面、模型下拉框、输入框工具行标签、配置表单集成和字典。 |
| `cordis.patch.yml` | 向 profile 插入 `oh-my-dsh` 行的 bundle 补丁。 |
| `locale/*.json` | Plugin Manager 显示元数据（简体中文、English、日本語）。 |
| `icon.svg` | 插件图标。 |
| `test/plugin.test.mjs` | Host 端单元测试。 |

## 灵感来源与归属

本插件仅使用 DSH 的公开插件 API 独立实现，不包含 `oh-my-openagent` 的代码或素材。灵感来源项目的名称与仓库见上方链接。
