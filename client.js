/**
 * Browser half of Oh My DSH: the Settings → Agent orchestration page.
 * Everything runs as one lazy module: React comes from the host module table,
 * settings are read and written through the shared ConfigForms service, and
 * model choices come from the live provider catalog Remote.
 */
window.__ModuleLoader__.load({
  id: '@local/oh-my-dsh',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore,
    } = React

    const FORM_NAMESPACE = 'oh-my-dsh'
    const LOCALE_NAMESPACE = 'oh-my-dsh:settings'
    const ROLE_IDS = ['architect', 'implementer', 'reviewer', 'researcher']
    const MAX_PARALLEL = 32
    const MAX_INSTRUCTIONS = 10000

    const ROLE_COPY = {
      architect: { name: 'roleArchitect', desc: 'roleArchitectDesc' },
      implementer: { name: 'roleImplementer', desc: 'roleImplementerDesc' },
      reviewer: { name: 'roleReviewer', desc: 'roleReviewerDesc' },
      researcher: { name: 'roleResearcher', desc: 'roleResearcherDesc' },
    }

    const MESSAGES = {
      en: {
        pageTitle: 'Agent orchestration',
        pageIntro: 'Turn the main chat into an orchestrator that delegates substantial, independent work to specialist roles. Each role can use its own model; the main chat coordinates, checks results, and answers the user.',
        dockAriaLabel: 'Orchestrator (all chats)',
        dockLabel: 'Orchestrator',
        dockOn: 'On',
        dockOff: 'Off',
        dockBusy: 'Switching…',
        dockFailed: 'Could not change orchestration.',
        dockNoRoles: 'Enable at least one role in Settings → Agent orchestration first.',
        dockHintOn: 'Click to turn agent orchestration off for all chats.',
        dockHintOff: 'Click to turn agent orchestration on for all chats.',
        dockReadOnly: 'Settings are read-only.',
        loading: 'Loading settings…',
        unavailable: 'Settings are unavailable because the orchestration host plugin is not active.',
        readOnly: 'This deployment is read-only; settings cannot be saved.',
        orchestratorTitle: 'Main chat orchestrator',
        orchestratorDesc: 'Adds orchestration instructions to each new main chat and exposes the delegate_role tool while at least one role is enabled.',
        enableOrchestration: 'Enable agent orchestration',
        modeLabel: 'Delegation style',
        modeHint: 'Controls how eagerly the main chat delegates substantial work to specialist roles.',
        modeBalanced: 'Balanced — handle small or tightly coupled work directly',
        modeDelegate: 'Delegation-first — plan, implement, and review through roles',
        maxParallelLabel: 'Concurrent role tasks',
        maxParallelHint: "Maximum unsettled delegate_role tasks per main chat (1–32). DSH's subagent capacity limit still applies separately.",
        maxParallelInvalid: 'Enter a whole number from 1 to 32.',
        aggregateSubagentResultsLabel: 'Collect subagent results into one prompt',
        aggregateSubagentResultsHint: 'The main chat finishes its output after delegating. When all running role tasks have finished, their results are inserted into the chat as one prompt and output resumes.',
        orchestratorModelLabel: 'Main-chat model',
        orchestratorModelHint: "Applied only when a new main chat starts. Existing chats keep the model chosen in the composer. Leave DSH's default to change nothing.",
        inheritOrchestratorModel: 'Use DSH default model',
        modelLabel: 'Model',
        effortLabel: 'Reasoning effort',
        effortDefault: 'Model default',
        effortInheritOrchestrator: 'Follows the selected model',
        effortInheritRole: 'Same as main chat',
        noReasoningLevels: 'This model exposes no reasoning levels',
        unavailableModel: 'Not in the current catalog',
        unavailableEffort: 'Unavailable for this model',
        staleModelHint: 'The saved model is not in the current provider catalog. Choose another model, or keep it if the provider still serves it.',
        staleEffortHint: 'The saved reasoning effort is not offered by the current catalog entry. Pick Model default or another level.',
        catalogLoading: 'Loading models…',
        catalogEmpty: 'No models are available from the configured providers. Configure a provider in Settings → Models, then refresh.',
        catalogError: 'Could not load models: {message}',
        catalogFailures: 'Some providers did not list models: {providers}',
        refreshModels: 'Refresh models',
        refreshingModels: 'Refreshing…',
        rolesTitle: 'Specialist roles',
        rolesDesc: "Each role runs in a fresh subagent with role-specific instructions. A model set to inherit uses the main chat's current model at delegation time.",
        noEnabledRoles: 'Orchestration is enabled but no specialist roles are enabled. Enable at least one role, or turn agent orchestration off.',
        roleEnabled: 'Enabled',
        roleArchitect: 'Architect',
        roleArchitectDesc: 'Investigates requirements and code, then returns an implementation plan with risks and acceptance criteria.',
        roleImplementer: 'Implementer',
        roleImplementerDesc: 'Makes scoped changes, follows existing patterns, and runs relevant checks.',
        roleReviewer: 'Reviewer',
        roleReviewerDesc: 'Reviews changes for correctness, edge cases, regressions, security, and test gaps with prioritized findings.',
        roleResearcher: 'Researcher',
        roleResearcherDesc: 'Investigates code, documentation, and external sources, returning concise evidence with locations.',
        inheritRoleModel: 'Inherit main chat model',
        instructionsLabel: 'Additional orchestrator instructions',
        instructionsHint: "Appended to the main chat's orchestrator prompt. Use it for workflow rules specific to your team.",
        instructionsPlaceholder: 'Example: Have the reviewer check changes before the final answer.',
        instructionsTooLong: 'Keep additional instructions under 10,000 characters.',
        save: 'Save',
        saving: 'Saving…',
        discard: 'Discard',
        resetDefaults: 'Reset to defaults',
        saved: 'Saved.',
        saveFailed: 'Could not save. Your draft is still here; review it and try again.',
        conflict: 'These settings also changed elsewhere: {fields}. Choose which values to keep before saving.',
        keepDraft: 'Keep my edits',
        useLatest: 'Use latest for conflicts',
        reasoningEffortInvalid: 'Choose a supported reasoning effort or Model default for each selected model.',
        invalidSettings: 'Fix the highlighted fields before saving.',
      },
      zh: {
        pageTitle: '智能体编排',
        pageIntro: '将主聊天设为编排器，把大型独立任务委派给专业角色。每个角色可使用不同模型，主聊天负责协调、检查结果并回复用户。',
        dockAriaLabel: '编排器（所有聊天）',
        dockLabel: '编排器',
        dockOn: '开启',
        dockOff: '关闭',
        dockBusy: '切换中…',
        dockFailed: '无法切换编排状态。',
        dockNoRoles: '请先在“设置 → 智能体编排”中启用至少一个角色。',
        dockHintOn: '点击关闭所有聊天的智能体编排。',
        dockHintOff: '点击开启所有聊天的智能体编排。',
        dockReadOnly: '设置为只读。',
        loading: '正在加载设置…',
        unavailable: '编排宿主插件未启用，无法使用这些设置。',
        readOnly: '当前部署为只读，无法保存设置。',
        orchestratorTitle: '主聊天编排器',
        orchestratorDesc: '为每个新主聊天添加编排指导，并在至少启用一个角色时提供 delegate_role 工具。',
        enableOrchestration: '启用智能体编排',
        modeLabel: '委派风格',
        modeHint: '控制主聊天将大型任务委派给专业角色的积极程度。',
        modeBalanced: '平衡 — 小型或紧密耦合任务直接处理',
        modeDelegate: '委派优先 — 通过角色规划、实现和评审',
        maxParallelLabel: '并发角色任务数',
        maxParallelHint: '每个主聊天可同时保持未完成的 delegate_role 任务上限（1–32）。DSH 自身的子代理容量限制仍单独生效。',
        maxParallelInvalid: '请输入 1 到 32 的整数。',
        aggregateSubagentResultsLabel: '汇总子代理结果并作为一条提示输入',
        aggregateSubagentResultsHint: '委派后先让主聊天结束当前输出。所有运行中的角色任务完成后，将结果合并为一条提示插入聊天并恢复输出。',
        orchestratorModelLabel: '主聊天模型',
        orchestratorModelHint: '仅在新建主聊天时应用。已有聊天保留在输入框中选择的模型。保持 DSH 默认则不做更改。',
        inheritOrchestratorModel: '使用 DSH 默认模型',
        modelLabel: '模型',
        effortLabel: '推理强度',
        effortDefault: '模型默认',
        effortInheritOrchestrator: '跟随所选模型',
        effortInheritRole: '与主聊天相同',
        noReasoningLevels: '此模型不提供推理级别',
        unavailableModel: '当前目录中不可用',
        unavailableEffort: '此模型不可用',
        staleModelHint: '已保存的模型不在当前提供商目录中。请选择其他模型；若提供商仍提供该模型，也可保留。',
        staleEffortHint: '当前目录中的模型不再提供已保存的推理强度。请选择模型默认或其他级别。',
        catalogLoading: '正在加载模型…',
        catalogEmpty: '已配置的提供商没有可用模型。请在“设置 → 模型”中配置提供商，然后刷新。',
        catalogError: '无法加载模型列表：{message}',
        catalogFailures: '部分提供商未能列出模型：{providers}',
        refreshModels: '刷新模型列表',
        refreshingModels: '刷新中…',
        rolesTitle: '专业角色',
        rolesDesc: '每个角色在带有专属指令的新子代理中运行。选择“继承”时，使用委派时主聊天的当前模型。',
        noEnabledRoles: '已启用编排，但没有启用任何专业角色。请至少启用一个角色，或关闭智能体编排。',
        roleEnabled: '启用',
        roleArchitect: '架构师',
        roleArchitectDesc: '调查需求和代码，返回包含风险与验收条件的实现计划。',
        roleImplementer: '实现者',
        roleImplementerDesc: '完成限定范围内的修改，遵循现有模式，并运行相关检查。',
        roleReviewer: '评审者',
        roleReviewerDesc: '检查正确性、边界情况、回归、安全和测试缺口，并按优先级给出发现。',
        roleResearcher: '研究员',
        roleResearcherDesc: '调查代码、文档和外部资料，返回带位置的简明证据。',
        inheritRoleModel: '继承主聊天模型',
        instructionsLabel: '额外的编排器指令',
        instructionsHint: '追加到主聊天的编排提示末尾，用于团队特定的工作流规则。',
        instructionsPlaceholder: '例如：最终回复前务必让评审者检查修改。',
        instructionsTooLong: '额外指令请保持在 10,000 个字符以内。',
        save: '保存',
        saving: '保存中…',
        discard: '放弃',
        resetDefaults: '恢复默认值',
        saved: '已保存。',
        saveFailed: '保存失败。草稿仍保留在此，请检查后重试。',
        conflict: '以下设置也在其他位置被修改：{fields}。保存前请选择要保留的值。',
        keepDraft: '保留我的修改',
        useLatest: '冲突项使用最新值',
        reasoningEffortInvalid: '请为每个所选模型选择受支持的推理强度或“模型默认”。',
        invalidSettings: '请先修正高亮的字段再保存。',
      },
      ja: {
        pageTitle: 'エージェントオーケストレーション',
        pageIntro: 'メインチャットをオーケストレーターにし、大きな独立作業を専門ロールへ委任できるようにします。ロールごとにモデルを選べ、メインチャットが全体を調整・検証して回答します。',
        dockAriaLabel: 'オーケストレーター（すべてのチャット）',
        dockLabel: 'オーケストレーター',
        dockOn: 'オン',
        dockOff: 'オフ',
        dockBusy: '切替中…',
        dockFailed: 'オーケストレーションを切り替えられませんでした。',
        dockNoRoles: '先に「設定 → エージェントオーケストレーション」で少なくとも1つのロールを有効にしてください。',
        dockHintOn: 'クリックしてすべてのチャットのエージェントオーケストレーションをオフにする',
        dockHintOff: 'クリックしてすべてのチャットのエージェントオーケストレーションをオンにする',
        dockReadOnly: '設定は読み取り専用です。',
        loading: '設定を読み込み中…',
        unavailable: 'オーケストレーション用ホストプラグインが有効ではないため、設定を利用できません。',
        readOnly: 'このデプロイメントでは設定を保存できません（読み取り専用）。',
        orchestratorTitle: 'メインチャットのオーケストレーター',
        orchestratorDesc: '新しいメインチャットに進行ルールを追加し、有効なロールが1つ以上あるとき `delegate_role` ツールを公開します。',
        enableOrchestration: 'エージェントオーケストレーションを有効にする',
        modeLabel: '委任スタイル',
        modeHint: 'メインチャットが大きな作業を専門ロールへ委任する積極性を選びます。',
        modeBalanced: 'バランス — 小さな作業や密結合な作業は直接対応',
        modeDelegate: '委任優先 — 設計・実装・レビューをロールに任せる',
        maxParallelLabel: '同時実行するロールタスク数',
        maxParallelHint: 'メインチャットごとに未完了で保持できる `delegate_role` タスクの上限（1〜32）。DSH本体のサブエージェント容量制限は別途適用されます。',
        maxParallelInvalid: '1〜32の整数を入力してください。',
        aggregateSubagentResultsLabel: 'サブエージェントの結果をまとめてプロンプトに流す',
        aggregateSubagentResultsHint: '委任後は先にメインチャットの出力を終え、実行中のロールタスクがすべて完了したら結果を1つのプロンプトとしてチャットに差し込み、出力を再開します。',
        orchestratorModelLabel: 'メインチャットのモデル',
        orchestratorModelHint: '新しく開始するメインチャットにのみ適用されます。既存チャットはコンポーザーで選んだモデルのままです。変更しない場合はDSHの既定モデルを選びます。',
        inheritOrchestratorModel: 'DSHの既定モデルを使う',
        modelLabel: 'モデル',
        effortLabel: '推論の深さ',
        effortDefault: 'モデル既定',
        effortInheritOrchestrator: '選択したモデルに従う',
        effortInheritRole: 'メインチャットと同じ',
        noReasoningLevels: 'このモデルには推論レベルがありません',
        unavailableModel: '現在のカタログにありません',
        unavailableEffort: 'このモデルでは利用できません',
        staleModelHint: '保存済みのモデルが現在のプロバイダーカタログにありません。別のモデルを選ぶか、プロバイダー側でまだ提供されている場合はそのまま保持できます。',
        staleEffortHint: '保存済みの推論の深さは、現在のカタログのモデルでは選べません。「モデル既定」または別のレベルを選び直してください。',
        catalogLoading: 'モデル一覧を読み込み中…',
        catalogEmpty: '設定済みのプロバイダーに利用可能なモデルがありません。「設定 → モデル」でプロバイダーを設定してから更新してください。',
        catalogError: 'モデル一覧を取得できませんでした: {message}',
        catalogFailures: '一部のプロバイダーでモデル一覧を取得できませんでした: {providers}',
        refreshModels: 'モデル一覧を更新',
        refreshingModels: '更新中…',
        rolesTitle: '専門ロール',
        rolesDesc: '各ロールは専用の指示を持つ新しいサブエージェントとして実行されます。「継承」を選ぶと、委任時点のメインチャットのモデルを使います。',
        noEnabledRoles: 'オーケストレーションは有効ですが、専門ロールが1つも有効ではありません。少なくとも1つのロールを有効にするか、オーケストレーション自体を無効にしてください。',
        roleEnabled: '有効',
        roleArchitect: 'アーキテクト',
        roleArchitectDesc: '要件とコードを調査し、実装計画・リスク・受け入れ条件を返します。',
        roleImplementer: '実装担当',
        roleImplementerDesc: '決められた範囲を実装し、既存の作法に従って関連する検証を実行します。',
        roleReviewer: 'レビュー担当',
        roleReviewerDesc: '正確性、エッジケース、回帰、セキュリティ、テスト不足を確認し、優先度付きで指摘します。',
        roleResearcher: '調査担当',
        roleResearcherDesc: 'コード・ドキュメント・外部情報を調査し、根拠と参照位置を簡潔に返します。',
        inheritRoleModel: 'メインチャットのモデルを継承',
        instructionsLabel: '追加のオーケストレーター指示',
        instructionsHint: 'メインチャットのオーケストレーター用プロンプト末尾に追加されます。チーム固有の進め方を書けます。',
        instructionsPlaceholder: '例: 最終回答の前に、必ずレビュー担当の確認を入れる。',
        instructionsTooLong: '追加指示は10,000文字以内にしてください。',
        save: '保存',
        saving: '保存中…',
        discard: '破棄',
        resetDefaults: '既定値に戻す',
        saved: '保存しました。',
        saveFailed: '保存に失敗しました。入力内容は保持されています。確認して再試行してください。',
        conflict: 'ほかの画面でも変更された項目があります：{fields}。保存前にどちらの値を残すか選んでください。',
        keepDraft: '自分の編集を残す',
        useLatest: '競合した項目だけ最新の値に戻す',
        reasoningEffortInvalid: '選択した各モデルで、対応している推論の深さまたは「モデル既定」を選んでください。',
        invalidSettings: '保存する前に、赤字の項目を修正してください。',
      },
    }

    const CSS = `
.omd-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 20px 0 8px;
  color: var(--dsw-alias-label-primary);
}
.omd-page * { box-sizing: border-box; }
.omd-header { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.omd-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.omd-intro { margin: 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.omd-form { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.omd-card { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1)); border-radius: var(--dsw-radius-xl, var(--dsw-radius-lg, 12px)); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base))); }
.omd-card-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
.omd-card-head-block { flex-direction: column; justify-content: flex-start; gap: 4px; }
.omd-card-title { margin: 0; font-size: 13px; line-height: 1.5; font-weight: 600; color: var(--dsw-alias-label-primary); }
.omd-card-desc { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.omd-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px 16px; min-width: 0; align-items: start; }
.omd-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.omd-label { font-size: 12px; line-height: 1.5; font-weight: 500; color: var(--dsw-alias-label-primary); }
.omd-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.omd-hint-error { color: var(--dsw-alias-state-error-primary); }
.omd-hint-success { color: var(--dsw-alias-state-success-primary); }
.omd-select, .omd-input, .omd-textarea { width: 100%; min-width: 0; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.5; }
.omd-select, .omd-input { height: 34px; padding: 0 10px; }
.omd-select { padding-right: 6px; }
.omd-textarea { min-height: 104px; padding: 8px 10px; resize: vertical; }
.omd-select:focus-visible, .omd-input:focus-visible, .omd-textarea:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.omd-select:disabled, .omd-input:disabled, .omd-textarea:disabled { opacity: 0.55; cursor: not-allowed; }
.omd-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.omd-check { display: inline-flex; align-items: flex-start; gap: 8px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-primary); cursor: pointer; }
.omd-check input { flex: none; width: 15px; height: 15px; margin: 2px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.omd-check input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.omd-check input:disabled { cursor: not-allowed; }
.omd-role-list { display: flex; flex-direction: column; gap: 0; min-width: 0; }
.omd-role { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding-top: 14px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.omd-role:first-child { padding-top: 0; border-top: 0; }
.omd-role-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 12px; }
.omd-role-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 220px; }
.omd-role-name { margin: 0; font-size: 13px; line-height: 1.5; font-weight: 600; color: var(--dsw-alias-label-primary); }
.omd-role-desc { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.omd-notice { margin: 0; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base)); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.omd-notice-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.omd-notice-row > p { margin: 0; min-width: 0; }
.omd-notice-warn { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
.omd-notice-error { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.omd-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; min-width: 0; }
.omd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.omd-button { appearance: none; display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; white-space: nowrap; }
.omd-primary { background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-base)); }
.omd-button:disabled { opacity: 0.45; cursor: not-allowed; }
.omd-button:focus-visible, .omd-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.omd-footer-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; }
.omd-link { appearance: none; border: 0; padding: 0; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.omd-link:disabled { opacity: 0.5; cursor: not-allowed; text-decoration: none; }
@media (hover: hover) {
  .omd-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base)); }
  .omd-primary:hover:not(:disabled) { background: var(--dsw-alias-label-primary); opacity: 0.86; }
}
@media (max-width: 420px) {
  .omd-card { padding: 12px; }
  .omd-actions { width: 100%; }
  .omd-primary { flex: 1 1 auto; }
}
`

    const TOOL_CSS = `
.omd-tool {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  row-gap: 2px;
  min-width: 0;
  max-width: 100%;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
}
.omd-tool-toggle {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  height: 28px;
  margin: 0;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.omd-tool-toggle:disabled {
  color: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)));
  cursor: default;
  opacity: 0.6;
}
.omd-tool-toggle:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)));
}
.omd-tool-track {
  position: relative;
  display: inline-block;
  flex: none;
  width: 26px;
  height: 14px;
  padding: 2px;
  box-sizing: border-box;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  transition: background-color 120ms ease;
}
.omd-tool-toggle[aria-checked="true"] .omd-tool-track { background: var(--dsw-alias-brand-primary); }
.omd-tool-thumb {
  display: block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-switch-thumb, var(--dsw-alias-label-secondary));
  transition: transform 120ms ease, background-color 120ms ease;
}
.omd-tool-toggle[aria-checked="true"] .omd-tool-thumb {
  background: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
  transform: translateX(12px);
}
.omd-tool-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.omd-tool-state { flex: none; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.omd-tool-toggle[aria-checked="true"] .omd-tool-state { color: var(--dsw-alias-brand-primary); }
.omd-tool-error {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
  font-weight: 400;
  overflow-wrap: anywhere;
}
@media (hover: hover) {
  .omd-tool-toggle:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
}
@media (prefers-reduced-motion: reduce) {
  .omd-tool-track, .omd-tool-thumb { transition: none; }
}
@container (max-width: 620px) {
  .omd-tool-state { display: none; }
}
@container (max-width: 460px) {
  .omd-tool-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .omd-tool-toggle { padding: 0 6px; }
}
`

    const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

    function normalizeModel(raw) {
      const route = isObject(raw) ? raw : {}
      const provider = typeof route.provider === 'string' ? route.provider.trim() : ''
      const model = typeof route.model === 'string' ? route.model.trim() : ''
      if (!provider || !model) return { provider: '', model: '', reasoningEffort: '' }
      const reasoningEffort = typeof route.reasoningEffort === 'string' ? route.reasoningEffort.trim() : ''
      return { provider, model, reasoningEffort }
    }

    function normalizeValue(raw) {
      const value = isObject(raw) ? raw : {}
      const rawRoles = isObject(value.roles) ? value.roles : {}
      const roles = {}
      for (const id of ROLE_IDS) {
        const rawRole = isObject(rawRoles[id]) ? rawRoles[id] : {}
        roles[id] = { enabled: rawRole.enabled !== false, ...normalizeModel(rawRole) }
      }
      const maxParallel = Number(value.maxParallel)
      return {
        enabled: value.enabled !== false,
        aggregateSubagentResults: value.aggregateSubagentResults !== false,
        delegationMode: value.delegationMode === 'delegate' ? 'delegate' : 'balanced',
        maxParallel: Number.isInteger(maxParallel) && maxParallel >= 1 && maxParallel <= MAX_PARALLEL ? maxParallel : 4,
        orchestratorModel: normalizeModel(value.orchestratorModel),
        roles,
        customInstructions: typeof value.customInstructions === 'string' ? value.customInstructions : '',
      }
    }

    function toDraft(value) {
      return { ...value, maxParallel: String(value.maxParallel) }
    }

    const FIELD_PATHS = [
      ['enabled'], ['delegationMode'], ['maxParallel'], ['aggregateSubagentResults'],
      ['orchestratorModel', 'provider'], ['orchestratorModel', 'model'], ['orchestratorModel', 'reasoningEffort'],
      ...ROLE_IDS.flatMap(id => [
        ['roles', id, 'enabled'], ['roles', id, 'provider'],
        ['roles', id, 'model'], ['roles', id, 'reasoningEffort'],
      ]),
      ['customInstructions'],
    ]

    const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right)

    function getPath(object, path) {
      let current = object
      for (const key of path) {
        if (!isObject(current)) return undefined
        current = current[key]
      }
      return current
    }

    function setPath(object, path, value) {
      const [head, ...rest] = path
      const copy = { ...object, [head]: rest.length === 0 ? value : setPath(isObject(object[head]) ? object[head] : {}, rest, value) }
      return copy
    }

    function mergeRemote(draft, base, remote) {
      let next = draft
      const conflicts = []
      for (const path of FIELD_PATHS) {
        const previous = getPath(base, path)
        const local = getPath(draft, path)
        const latest = getPath(remote, path)
        if (sameValue(local, previous)) {
          if (!sameValue(latest, previous)) next = setPath(next, path, latest)
        } else if (!sameValue(latest, previous) && !sameValue(latest, local)) {
          conflicts.push(path.join('.'))
        }
      }
      return { draft: next, conflicts }
    }

    function validateDraft(draft, groups = []) {
      const raw = String(draft.maxParallel).trim()
      const value = Number(raw)
      if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > MAX_PARALLEL) {
        return 'maxParallelInvalid'
      }
      if (typeof draft.customInstructions === 'string' && draft.customInstructions.length > MAX_INSTRUCTIONS) {
        return 'instructionsTooLong'
      }
      if (draft.enabled === true && !ROLE_IDS.some(id => draft.roles && draft.roles[id] && draft.roles[id].enabled)) {
        return 'noEnabledRoles'
      }
      if (draft.enabled && (modelEffortInvalid(draft.orchestratorModel, groups)
        || ROLE_IDS.some(id => draft.roles[id].enabled && modelEffortInvalid(draft.roles[id], groups)))) {
        return 'reasoningEffortInvalid'
      }
      return null
    }

    function modelToken(provider, model) {
      return JSON.stringify([provider, model])
    }

    function parseModelToken(token) {
      if (typeof token !== 'string' || token === '') return null
      try {
        const parsed = JSON.parse(token)
        if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
          return { provider: parsed[0], model: parsed[1] }
        }
      } catch (_error) {
        // fall through
      }
      return null
    }

    function findModel(groups, provider, model) {
      for (const group of groups) {
        if (!group || group.id !== provider || !Array.isArray(group.models)) continue
        for (const entry of group.models) {
          if (entry && entry.id === model) return entry
        }
      }
      return null
    }

    function modelEffortInvalid(model, groups) {
      if (!model || model.provider === '' || model.model === '' || !model.reasoningEffort) return false
      const entry = findModel(groups, model.provider, model.model)
      if (entry === null) return false
      const efforts = Array.isArray(entry.reasoning && entry.reasoning.efforts) ? entry.reasoning.efforts : []
      return !efforts.some(effort => effort && effort.id === model.reasoningEffort)
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function useLocaleSnapshot(ctx) {
      const subscribe = useCallback(listener => ctx.locale.subscribe(listener), [ctx])
      const getSnapshot = useCallback(() => ctx.locale.getSnapshot(), [ctx])
      return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    function useConfigForm(form) {
      const subscribe = useCallback(listener => form.subscribe(listener), [form])
      const getSnapshot = useCallback(() => form.getSnapshot(), [form])
      return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    function useModelCatalog(ctx) {
      const [catalog, setCatalog] = useState({
        phase: 'loading', groups: [], failures: [], defaultSelection: null, error: null,
      })
      const aliveRef = useRef(true)
      const generationRef = useRef(0)

      const refresh = useCallback(async () => {
        const generation = ++generationRef.current
        setCatalog(previous => ({
          ...previous,
          phase: previous.groups.length > 0 ? 'refreshing' : 'loading',
          error: null,
        }))
        try {
          const result = await ctx.remote.models.catalog()
          if (!aliveRef.current || generation !== generationRef.current) return
          if (!result || !result.ok) {
            const error = result && result.error
            throw new Error(error ? (error.message || error.code || 'unknown error') : 'empty catalog response')
          }
          const value = isObject(result.value) ? result.value : {}
          setCatalog({
            phase: 'ready',
            groups: Array.isArray(value.groups) ? value.groups : [],
            failures: Array.isArray(value.failures) ? value.failures : [],
            defaultSelection: isObject(value.default) ? value.default : null,
            error: null,
          })
        } catch (error) {
          if (!aliveRef.current || generation !== generationRef.current) return
          setCatalog(previous => ({ ...previous, phase: 'error', error: messageOf(error) }))
        }
      }, [ctx])

      useEffect(() => {
        aliveRef.current = true
        void refresh()
        const disposers = []
        const add = (register) => {
          try {
            const dispose = register()
            if (typeof dispose === 'function') disposers.push(dispose)
          } catch (error) {
            console.warn('oh-my-dsh: catalog subscription failed', error)
          }
        }
        const remote = ctx.remote
        if (remote && typeof remote.$on === 'function') {
          for (const event of [
            'llm/adapters-updated', 'llm/models-updated', 'settings/document-updated',
            'credentials/record-updated', 'credentials/reference-updated',
          ]) {
            add(() => remote.$on(event, () => { void refresh() }))
          }
        }
        if (typeof ctx.on === 'function') {
          add(() => ctx.on('connection/reset', () => { void refresh() }))
        }
        return () => {
          aliveRef.current = false
          for (const dispose of disposers) {
            try { dispose() } catch (error) { console.warn('oh-my-dsh: catalog cleanup failed', error) }
          }
        }
      }, [ctx, refresh])

      return [catalog, refresh]
    }

    function ModelSelect(props) {
      const {
        id, label, hint, hintId, model, groups, onChange, disabled, ariaLabel,
        inheritLabel, catalogObserved, t,
      } = props
      const value = model.provider !== '' && model.model !== '' ? modelToken(model.provider, model.model) : ''
      const known = value !== '' && findModel(groups, model.provider, model.model) !== null
      const options = [
        h('option', { key: 'inherit', value: '' }, inheritLabel),
      ]
      if (value !== '' && !known) {
        const savedLabel = !catalogObserved
          ? `${model.provider}/${model.model}`
          : `${model.provider}/${model.model} — ${t('unavailableModel')}`
        options.push(h('option', { key: 'saved', value }, savedLabel))
      }
      groups.forEach((group, groupIndex) => {
        if (!group) return
        const models = Array.isArray(group.models) ? group.models : []
        const children = models.map((entry, modelIndex) => {
          if (!entry) return null
          const optionValue = modelToken(group.id, entry.id)
          const name = entry.name && entry.name !== entry.id ? `${entry.name} (${entry.id})` : entry.id
          return h('option', { key: `model-${groupIndex}-${modelIndex}`, value: optionValue }, name)
        })
        options.push(h('optgroup', { key: `group-${group.id}-${groupIndex}`, label: group.name || group.id || '' }, children))
      })
      return h('div', { className: 'omd-field' }, [
        h('label', { key: 'label', htmlFor: id, className: 'omd-label' }, label),
        h('select', {
          key: 'control',
          id,
          className: 'omd-select',
          value,
          disabled,
          'aria-label': ariaLabel,
          'aria-describedby': hint ? hintId : undefined,
          onChange: (event) => {
            const picked = parseModelToken(event.target.value)
            if (picked === null) onChange({ provider: '', model: '', reasoningEffort: '' })
            else onChange({ provider: picked.provider, model: picked.model, reasoningEffort: '' })
          },
        }, options),
        hint ? h('p', { key: 'hint', id: hintId, className: 'omd-hint' }, hint) : null,
      ])
    }

    function EffortSelect(props) {
      const {
        id, label, hintId, model, groups, onChange, disabled, ariaLabel,
        inheritLabel, catalogObserved, checkInvalid, t,
      } = props
      const hasRoute = model.provider !== '' && model.model !== ''
      const saved = model.reasoningEffort || ''
      const found = hasRoute ? findModel(groups, model.provider, model.model) : null
      let controlDisabled = disabled
      let hint = null
      let invalidEffort = false
      let choices
      if (!hasRoute) {
        choices = [{ value: '', label: inheritLabel }]
        controlDisabled = true
      } else if (found === null) {
        if (!catalogObserved) {
          choices = [{ value: saved, label: saved === '' ? t('effortDefault') : saved }]
        } else {
          choices = saved === ''
            ? [{ value: '', label: t('effortDefault') }]
            : [{ value: saved, label: `${saved} — ${t('unavailableEffort')}` }]
          hint = t('staleModelHint')
        }
        controlDisabled = true
      } else {
        const efforts = Array.isArray(found.reasoning && found.reasoning.efforts) ? found.reasoning.efforts : []
        if (efforts.length === 0) {
          if (saved !== '' && !efforts.some(effort => effort && effort.id === saved)) {
            choices = [
              { value: '', label: t('effortDefault') },
              { value: saved, label: `${saved} — ${t('unavailableEffort')}` },
            ]
            hint = t('staleEffortHint')
            invalidEffort = checkInvalid
          } else {
            controlDisabled = true
            choices = [{ value: '', label: t('noReasoningLevels') }]
          }
        } else {
          choices = [{ value: '', label: t('effortDefault') }]
          for (const effort of efforts) {
            if (!effort) continue
            choices.push({ value: effort.id, label: effort.name || effort.id })
          }
          if (saved !== '' && !efforts.some(effort => effort && effort.id === saved)) {
            choices.push({ value: saved, label: `${saved} — ${t('unavailableEffort')}` })
            hint = t('staleEffortHint')
            invalidEffort = checkInvalid
          }
        }
      }
      return h('div', { className: 'omd-field' }, [
        h('label', { key: 'label', htmlFor: id, className: 'omd-label' }, label),
        h('select', {
          key: 'control',
          id,
          className: 'omd-select',
          value: saved,
          disabled: controlDisabled,
          'aria-label': ariaLabel,
          'aria-describedby': hint ? hintId : undefined,
          onChange: event => onChange(event.target.value),
        }, choices.map(choice => h('option', { key: choice.value || '__default', value: choice.value }, choice.label))),
        hint
          ? h('p', {
            key: 'hint',
            id: hintId,
            className: invalidEffort ? 'omd-hint omd-hint-error' : 'omd-hint',
          }, hint)
          : null,
      ])
    }

    function RoleCard(props) {
      const {
        role, draftRole, groups, controlsDisabled, catalogObserved, orchestratorEnabled, uid, t, onChange,
      } = props
      const copy = ROLE_COPY[role]
      const roleTitle = t(copy.name)
      const fieldsDisabled = controlsDisabled || !draftRole.enabled
      const model = {
        provider: draftRole.provider,
        model: draftRole.model,
        reasoningEffort: '',
      }
      const effortModel = {
        provider: draftRole.provider,
        model: draftRole.model,
        reasoningEffort: draftRole.reasoningEffort,
      }
      return h('div', {
        className: 'omd-role',
        role: 'group',
        'aria-labelledby': `${uid}-${role}-name`,
      }, [
        h('div', { key: 'head', className: 'omd-role-head' }, [
          h('div', { key: 'copy', className: 'omd-role-copy' }, [
            h('h4', { key: 'name', id: `${uid}-${role}-name`, className: 'omd-role-name' }, roleTitle),
            h('p', { key: 'desc', className: 'omd-role-desc' }, t(copy.desc)),
          ]),
          h('label', { key: 'toggle', className: 'omd-check' }, [
            h('input', {
              type: 'checkbox',
              checked: draftRole.enabled,
              disabled: controlsDisabled,
              'aria-label': `${roleTitle}: ${t('roleEnabled')}`,
              onChange: event => onChange({ ...draftRole, enabled: event.target.checked }),
            }),
            h('span', null, t('roleEnabled')),
          ]),
        ]),
        h('div', { key: 'fields', className: 'omd-grid' }, [
          h(ModelSelect, {
            key: 'model',
            id: `${uid}-${role}-model`,
            label: t('modelLabel'),
            ariaLabel: `${roleTitle}: ${t('modelLabel')}`,
            model,
            groups,
            disabled: fieldsDisabled,
            inheritLabel: t('inheritRoleModel'),
            catalogObserved,
            t,
            onChange: (next) => {
              onChange({ ...draftRole, provider: next.provider, model: next.model, reasoningEffort: '' })
            },
          }),
          h(EffortSelect, {
            key: 'effort',
            id: `${uid}-${role}-effort`,
            label: t('effortLabel'),
            ariaLabel: `${roleTitle}: ${t('effortLabel')}`,
            hintId: `${uid}-${role}-effort-hint`,
            model: effortModel,
            groups,
            disabled: fieldsDisabled,
            inheritLabel: t('effortInheritRole'),
            catalogObserved,
            checkInvalid: orchestratorEnabled && draftRole.enabled,
            t,
            onChange: effort => onChange({ ...draftRole, reasoningEffort: effort }),
          }),
        ]),
      ])
    }

    function makeComposerToggle(ctx, form) {
      return function OrchestratorComposerToggle() {
        useLocaleSnapshot(ctx)
        const t = ctx.locale.bind(LOCALE_NAMESPACE)
        const formSnap = useConfigForm(form)
        const [pending, setPending] = useState(false)
        const [errorKey, setErrorKey] = useState(null)
        const ready = formSnap.status === 'ready'
        const value = ready && isObject(formSnap.value) ? formSnap.value : {}
        const enabled = value.enabled !== false
        const writable = ready && formSnap.writable === true
        const roles = isObject(value.roles) ? value.roles : {}
        const hasEnabledRole = ROLE_IDS.some(id => (isObject(roles[id]) ? roles[id].enabled !== false : true))
        const configSignature = ready ? JSON.stringify([enabled, roles]) : 'not-ready'
        const seenConfig = useRef(configSignature)
        useEffect(() => {
          if (seenConfig.current === configSignature) return
          seenConfig.current = configSignature
          setErrorKey(null)
        }, [configSignature])
        if (!ready) return null
        const title = !writable ? t('dockReadOnly') : enabled ? t('dockHintOn') : t('dockHintOff')
        const toggle = async () => {
          if (pending || !writable) return
          if (!enabled && !hasEnabledRole) {
            setErrorKey('dockNoRoles')
            return
          }
          setPending(true)
          setErrorKey(null)
          try {
            const accepted = await form.set('enabled', !enabled)
            if (!accepted) setErrorKey('dockFailed')
          } catch (_error) {
            setErrorKey('dockFailed')
          } finally {
            setPending(false)
          }
        }
        return h(React.Fragment, null,
          h('style', { key: 'style' }, TOOL_CSS),
          h('span', { key: 'toggle', className: 'omd-tool' }, [
            h('button', {
              key: 'toggle',
              type: 'button',
              role: 'switch',
              'aria-checked': enabled,
              'aria-label': t('dockAriaLabel'),
              'aria-busy': pending ? 'true' : undefined,
              className: 'omd-tool-toggle',
              disabled: pending || !writable,
              title,
              onClick: () => { void toggle() },
            }, [
              h('span', { key: 'track', className: 'omd-tool-track', 'aria-hidden': true },
                h('span', { className: 'omd-tool-thumb' })),
              h('span', { key: 'label', className: 'omd-tool-label' }, t('dockLabel')),
              h('span', { key: 'state', className: 'omd-tool-state' },
                pending ? t('dockBusy') : enabled ? t('dockOn') : t('dockOff')),
            ]),
            errorKey !== null
              ? h('span', { key: 'error', className: 'omd-tool-error', role: 'status' }, t(errorKey))
              : null,
          ]),
        )
      }
    }

    function makeSettingsPage(ctx, form) {
      return function SettingsPage() {
      useLocaleSnapshot(ctx)
      const t = ctx.locale.bind(LOCALE_NAMESPACE)
      const uid = useId()
      const formSnap = useConfigForm(form)
      const [catalog, refreshCatalog] = useModelCatalog(ctx)
      const value = useMemo(
        () => (formSnap.status === 'ready' ? normalizeValue(formSnap.value) : null),
        [formSnap.status, formSnap.value],
      )
      const [draft, setDraft] = useState(null)
      const lastSnapshotRef = useRef(null)
      const draftRef = useRef(null)
      const [notice, setNotice] = useState(null)
      const [saving, setSaving] = useState(false)
      const [conflict, setConflict] = useState(false)
      const [pendingConflicts, setPendingConflicts] = useState([])
      draftRef.current = draft

      useEffect(() => {
        if (value === null) {
          lastSnapshotRef.current = null
          return
        }
        const previous = lastSnapshotRef.current
        lastSnapshotRef.current = value
        if (previous === null) {
          setDraft(toDraft(value))
          setPendingConflicts([])
          return
        }
        const current = draftRef.current
        if (current === null) {
          setDraft(toDraft(value))
          return
        }
        const merged = mergeRemote(current, toDraft(previous), toDraft(value))
        setPendingConflicts(existing => {
          const remote = toDraft(value)
          const active = existing.filter(field => {
            const path = field.split('.')
            return !sameValue(getPath(merged.draft, path), getPath(remote, path))
          })
          return [...new Set([...active, ...merged.conflicts])]
        })
        setDraft(merged.draft)
      }, [value])

      const catalogObserved = catalog.phase === 'ready' || catalog.phase === 'refreshing' || catalog.groups.length > 0
      const validationKey = draft === null ? null : validateDraft(draft, catalogObserved ? catalog.groups : [])
      const noEnabledRoles = draft !== null && draft.enabled === true
        && !ROLE_IDS.some(id => draft.roles[id] && draft.roles[id].enabled)
      const savedDraft = value === null ? null : toDraft(value)
      const dirty = draft !== null && savedDraft !== null
        && FIELD_PATHS.some(path => !sameValue(getPath(draft, path), getPath(savedDraft, path)))
      const conflictFields = (() => {
        if (draft === null || value === null) return []
        return pendingConflicts.filter(field => {
          const path = field.split('.')
          return !sameValue(getPath(draft, path), getPath(value, path))
        })
      })()
      const writable = formSnap.writable === true
      const controlsDisabled = saving || !writable
      const catalogBusy = catalog.phase === 'loading' || catalog.phase === 'refreshing'

      const update = useCallback((updater) => {
        setNotice(null)
        setDraft(current => (current === null ? current : updater(current)))
      }, [])

      const discard = useCallback(() => {
        if (value === null) return
        setDraft(toDraft(value))
        setNotice(null)
        setConflict(false)
        setPendingConflicts([])
      }, [value])

      const resetDefaults = useCallback(() => {
        setNotice(null)
        setConflict(false)
        setPendingConflicts([])
        setDraft(toDraft(normalizeValue({})))
      }, [])

      const submit = async (event) => {
        event.preventDefault()
        if (draft === null || value === null || saving || !writable) return
        if (conflictFields.length > 0) {
          setConflict(true)
          return
        }
        if (validationKey !== null) {
          setNotice({ kind: 'error', key: validationKey, detail: '' })
          return
        }
        const ops = []
        for (const field of ['enabled', 'delegationMode', 'maxParallel', 'aggregateSubagentResults', 'orchestratorModel', 'customInstructions']) {
          const next = field === 'maxParallel' ? Number(draft.maxParallel) : draft[field]
          const actualValue = field === 'maxParallel' ? String(value[field]) : value[field]
          const nextComparable = field === 'maxParallel' ? String(next) : next
          if (JSON.stringify(nextComparable) !== JSON.stringify(actualValue)) {
            ops.push({ op: 'set', path: [field], value: next })
          }
        }
        for (const id of ROLE_IDS) {
          const nextRole = draft.roles[id]
          for (const key of ['enabled', 'provider', 'model', 'reasoningEffort']) {
            if (nextRole[key] !== value.roles[id][key]) {
              ops.push({ op: 'set', path: ['roles', id, key], value: nextRole[key] })
            }
          }
        }
        if (ops.length === 0) return
        setSaving(true)
        setNotice(null)
        try {
          const accepted = await form.mutate(ops)
          if (accepted) {
            setNotice({ kind: 'success', key: 'saved', detail: '' })
            setConflict(false)
            setPendingConflicts([])
          } else {
            setConflict(true)
            setNotice({ kind: 'error', key: 'saveFailed', detail: '' })
          }
        } catch (error) {
          setNotice({ kind: 'error', key: 'saveFailed', detail: messageOf(error) })
        } finally {
          setSaving(false)
        }
      }

      const titleId = `${uid}-title`
      const header = h('header', { key: 'header', className: 'omd-header' }, [
        h('h2', { key: 'title', id: titleId, className: 'omd-title' }, t('pageTitle')),
        h('p', { key: 'intro', className: 'omd-intro' }, t('pageIntro')),
      ])
      const style = h('style', { key: 'style' }, CSS)
      const resolveConflicts = () => {
        const latest = toDraft(value)
        let next = draft
        for (const field of conflictFields) {
          const path = field.split('.')
          next = setPath(next, path, getPath(latest, path))
        }
        setDraft(next)
        setPendingConflicts(existing => existing.filter(field => !conflictFields.includes(field)))
        setConflict(false)
        setNotice(null)
        // Resolve only fields that changed on both sides.
      }

      if (formSnap.status === 'unavailable') {
        return h('section', { className: 'omd-page', 'aria-labelledby': titleId }, [
          style, header,
          h('p', { key: 'unavailable', className: 'omd-notice', role: 'status' }, t('unavailable')),
        ])
      }
      if (formSnap.status === 'loading' || value === null || draft === null) {
        return h('section', { className: 'omd-page', 'aria-labelledby': titleId }, [
          style, header,
          h('p', { key: 'loading', className: 'omd-notice', role: 'status' }, t('loading')),
        ])
      }

      const messages = []
      if (conflict && conflictFields.length > 0) {
        // Resolve only fields changed on both sides.
        messages.push(h('div', {
          key: 'conflict',
          className: 'omd-notice omd-notice-error omd-notice-row',
          role: 'alert',
        }, [
          h('p', { key: 'message' }, t('conflict', { fields: conflictFields.join(', ') })),
          h('div', { key: 'actions', className: 'omd-actions' }, [
            h('button', {
              key: 'save-again',
              type: 'button',
              className: 'omd-link',
              onClick: () => {
                setPendingConflicts(existing => existing.filter(field => !conflictFields.includes(field)))
                setConflict(false)
                setNotice({ kind: 'info', key: 'keepDraft', detail: '' })
              },
            }, t('keepDraft')),
            h('button', {
              key: 'use-latest',
              type: 'button',
              className: 'omd-link',
              onClick: resolveConflicts,
            }, t('useLatest')),
          ]),
        ]))
      }
      if (!writable) {
        messages.push(h('p', { key: 'readonly', className: 'omd-notice', role: 'status' }, t('readOnly')))
      }
      if (catalog.error !== null) {
        messages.push(h('div', {
          key: 'catalog-error',
          className: 'omd-notice omd-notice-error omd-notice-row',
          role: 'status',
        }, [
          h('p', { key: 'message' }, t('catalogError', { message: catalog.error })),
          h('button', {
            key: 'retry',
            type: 'button',
            className: 'omd-link',
            disabled: catalogBusy,
            onClick: () => { void refreshCatalog() },
          }, t('refreshModels')),
        ]))
      } else if (catalog.phase === 'loading' && catalog.groups.length === 0) {
        messages.push(h('p', {
          key: 'catalog-loading',
          className: 'omd-notice',
          role: 'status',
        }, t('catalogLoading')))
      } else if (catalog.failures.length > 0) {
        const providers = catalog.failures.map(failure => (failure && (failure.name || failure.id)) || '?').join(', ')
        messages.push(h('p', {
          key: 'catalog-failures',
          className: 'omd-notice omd-notice-warn',
          role: 'status',
        }, t('catalogFailures', { providers })))
      } else if (catalogObserved && catalog.groups.length === 0) {
        messages.push(h('p', {
          key: 'catalog-empty',
          className: 'omd-notice',
          role: 'status',
        }, t('catalogEmpty')))
      }

      const maxInvalid = validationKey === 'maxParallelInvalid'
      const instructionsInvalid = validationKey === 'instructionsTooLong'
      const saveDisabled = saving || !writable || !dirty || validationKey !== null
      const refreshLabel = catalog.phase === 'loading'
        ? t('catalogLoading')
        : catalog.phase === 'refreshing' ? t('refreshingModels') : t('refreshModels')
      const noticeText = notice === null
        ? ''
        : `${t(notice.key)}${notice.detail ? ` (${notice.detail})` : ''}`

      const orchestratorCard = h('section', {
        key: 'orchestrator',
        className: 'omd-card',
        'aria-labelledby': `${uid}-orchestrator`,
      }, [
        h('div', { key: 'head', className: 'omd-card-head' }, [
          h('div', { key: 'copy' }, [
            h('h3', { key: 'title', id: `${uid}-orchestrator`, className: 'omd-card-title' }, t('orchestratorTitle')),
            h('p', { key: 'desc', className: 'omd-card-desc' }, t('orchestratorDesc')),
          ]),
          h('label', { key: 'toggle', className: 'omd-check' }, [
            h('input', {
              type: 'checkbox',
              checked: draft.enabled,
              disabled: controlsDisabled,
              onChange: event => update(current => ({ ...current, enabled: event.target.checked })),
            }),
            h('span', null, t('enableOrchestration')),
          ]),
        ]),
        h('div', { key: 'fields', className: 'omd-grid' }, [
          h('div', { key: 'mode', className: 'omd-field' }, [
            h('label', { key: 'label', htmlFor: `${uid}-mode`, className: 'omd-label' }, t('modeLabel')),
            h('select', {
              key: 'control',
              id: `${uid}-mode`,
              className: 'omd-select',
              value: draft.delegationMode,
              disabled: controlsDisabled,
              'aria-describedby': `${uid}-mode-hint`,
              onChange: event => update(current => ({ ...current, delegationMode: event.target.value })),
            }, [
              h('option', { key: 'balanced', value: 'balanced' }, t('modeBalanced')),
              h('option', { key: 'delegate', value: 'delegate' }, t('modeDelegate')),
            ]),
            h('p', { key: 'hint', id: `${uid}-mode-hint`, className: 'omd-hint' }, t('modeHint')),
          ]),
          h('div', { key: 'parallel', className: 'omd-field' }, [
            h('label', { key: 'label', htmlFor: `${uid}-parallel`, className: 'omd-label' }, t('maxParallelLabel')),
            h('input', {
              key: 'control',
              id: `${uid}-parallel`,
              className: 'omd-input',
              type: 'number',
              inputMode: 'numeric',
              min: 1,
              max: MAX_PARALLEL,
              step: 1,
              value: draft.maxParallel,
              disabled: controlsDisabled,
              'aria-invalid': maxInvalid ? 'true' : undefined,
              'aria-describedby': `${uid}-parallel-hint`,
              onChange: event => update(current => ({ ...current, maxParallel: event.target.value })),
            }),
            h('p', {
              key: 'hint',
              id: `${uid}-parallel-hint`,
              className: maxInvalid ? 'omd-hint omd-hint-error' : 'omd-hint',
            }, maxInvalid ? t('maxParallelInvalid') : t('maxParallelHint')),
          ]),
          h(ModelSelect, {
            key: 'model',
            id: `${uid}-orchestrator-model`,
            label: t('orchestratorModelLabel'),
            hint: t('orchestratorModelHint'),
            hintId: `${uid}-orchestrator-model-hint`,
            model: draft.orchestratorModel,
            groups: catalog.groups,
            disabled: controlsDisabled,
            inheritLabel: t('inheritOrchestratorModel'),
            catalogObserved,
            t,
            onChange: next => update(current => ({ ...current, orchestratorModel: next })),
          }),
          h(EffortSelect, {
            key: 'effort',
            id: `${uid}-orchestrator-effort`,
            label: t('effortLabel'),
            hintId: `${uid}-orchestrator-effort-hint`,
            model: draft.orchestratorModel,
            groups: catalog.groups,
            disabled: controlsDisabled,
            inheritLabel: t('effortInheritOrchestrator'),
            catalogObserved,
            checkInvalid: draft.enabled,
            t,
            onChange: effort => update(current => ({
              ...current,
              orchestratorModel: { ...current.orchestratorModel, reasoningEffort: effort },
            })),
          }),
        ]),
        h('div', { key: 'aggregate', className: 'omd-field' }, [
          h('label', { key: 'label', className: 'omd-check' }, [
            h('input', {
              key: 'control',
              type: 'checkbox',
              checked: draft.aggregateSubagentResults,
              disabled: controlsDisabled,
              'aria-label': t('aggregateSubagentResultsLabel'),
              'aria-describedby': `${uid}-aggregate-hint`,
              onChange: event => update(current => ({ ...current, aggregateSubagentResults: event.target.checked })),
            }),
            h('span', null, t('aggregateSubagentResultsLabel')),
          ]),
          h('p', { key: 'hint', id: `${uid}-aggregate-hint`, className: 'omd-hint' }, t('aggregateSubagentResultsHint')),
        ]),
      ])

      const rolesCard = h('section', {
        key: 'roles',
        className: 'omd-card',
        'aria-labelledby': `${uid}-roles`,
      }, [
        h('div', { key: 'head', className: 'omd-card-head omd-card-head-block' }, [
          h('h3', { key: 'title', id: `${uid}-roles`, className: 'omd-card-title' }, t('rolesTitle')),
          h('p', { key: 'desc', className: 'omd-card-desc' }, t('rolesDesc')),
          noEnabledRoles
            ? h('p', { key: 'roles-warning', className: 'omd-hint omd-hint-error', role: 'alert' }, t('noEnabledRoles'))
            : null,
        ]),
        h('div', { key: 'list', className: 'omd-role-list' }, ROLE_IDS.map(role => h(RoleCard, {
          key: role,
          role,
          draftRole: draft.roles[role],
          groups: catalog.groups,
          controlsDisabled,
          catalogObserved,
          orchestratorEnabled: draft.enabled,
          uid,
          t,
          onChange: nextRole => update(current => ({
            ...current,
            roles: { ...current.roles, [role]: nextRole },
          })),
        }))),
      ])

      const instructionsCard = h('section', {
        key: 'instructions',
        className: 'omd-card',
        'aria-labelledby': `${uid}-instructions`,
      }, [
        h('label', { key: 'label', id: `${uid}-instructions`, htmlFor: `${uid}-instructions-input`, className: 'omd-label' }, t('instructionsLabel')),
        h('textarea', {
          key: 'control',
          id: `${uid}-instructions-input`,
          className: 'omd-textarea',
          rows: 5,
          maxLength: MAX_INSTRUCTIONS,
          spellCheck: false,
          value: draft.customInstructions,
          disabled: controlsDisabled,
          placeholder: t('instructionsPlaceholder'),
          'aria-invalid': instructionsInvalid ? 'true' : undefined,
          'aria-describedby': `${uid}-instructions-hint`,
          onChange: event => update(current => ({ ...current, customInstructions: event.target.value })),
        }),
        h('p', {
          key: 'hint',
          id: `${uid}-instructions-hint`,
          className: instructionsInvalid ? 'omd-hint omd-hint-error' : 'omd-hint',
        }, instructionsInvalid ? t('instructionsTooLong') : t('instructionsHint')),
      ])

      const footer = h('div', { key: 'footer', className: 'omd-footer' }, [
        h('div', { key: 'actions', className: 'omd-actions' }, [
          h('button', {
            key: 'save',
            type: 'submit',
            className: 'omd-button omd-primary',
            disabled: saveDisabled,
          }, saving ? t('saving') : t('save')),
          h('button', {
            key: 'discard',
            type: 'button',
            className: 'omd-button',
            disabled: !dirty || saving,
            onClick: discard,
          }, t('discard')),
          h('button', {
            key: 'reset',
            type: 'button',
            className: 'omd-button',
            disabled: controlsDisabled,
            onClick: resetDefaults,
          }, t('resetDefaults')),
        ]),
        h('div', { key: 'meta', className: 'omd-footer-meta' }, [
          h('button', {
            key: 'refresh',
            type: 'button',
            className: 'omd-link',
            disabled: catalogBusy,
            onClick: () => { void refreshCatalog() },
          }, refreshLabel),
          notice === null ? null : h('p', {
            key: 'notice',
            role: 'status',
            className: notice.kind === 'error' ? 'omd-hint omd-hint-error' : 'omd-hint omd-hint-success',
          }, noticeText),
        ]),
      ])

      return h('section', { className: 'omd-page', 'aria-labelledby': titleId }, [
        style,
        header,
        ...messages,
        h('form', { key: 'form', className: 'omd-form', noValidate: true, onSubmit: submit }, [
          orchestratorCard,
          rolesCard,
          instructionsCard,
          footer,
        ]),
      ])
      }
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote:models', 'configForms'],
      apply(ctx) {
        const form = ctx.configForms.get(FORM_NAMESPACE)
        const SettingsPage = makeSettingsPage(ctx, form)
        const OrchestratorComposerToggle = makeComposerToggle(ctx, form)
        const t = ctx.locale.bind(LOCALE_NAMESPACE)
        ctx.effect(
          () => ctx.locale.register(LOCALE_NAMESPACE, MESSAGES),
          'oh-my-dsh: settings dictionaries',
        )
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'oh-my-dsh',
          order: 40,
          label: () => t('pageTitle'),
        }, SettingsPage))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'oh-my-dsh-orchestrator-toggle',
          order: -10,
        }, OrchestratorComposerToggle))
      },
    }
  },
})
