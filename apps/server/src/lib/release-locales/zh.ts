import type { ReleaseLocale } from "../release-content";

const locale = {
  ui: {
    allReleases: "全部版本",
    backToReleases: "返回更新日志",
    firstRelease: "这是第一个版本",
    historyDescription: "打开历史记录即可查看所有已发布的标签。",
    latestRelease: "您已是最新版本",
    metaDescription: "Pinar 每个已打标签版本的官方说明。",
    next: "下一篇",
    pageDescription:
      "每条说明都对应已发布的版本或为下一次发布准备的版本，不会混入范围之外的工作。",
    pageTitle: "Pinar 新功能",
    previous: "上一篇",
    releaseNavigation: "版本导航",
    releaseNotFound: "未找到该版本",
    releaseNotFoundDescription: "该版本不在已发布的历史记录中。",
    upcomingRelease: "下一个版本 · 尚未发布",
    viewDetails: "查看详情",
    whatChanged: "更新内容",
  },
  releases: {
    "v0.11.2": {
      changes: {
        "release-integration-checks": {
          description:
            "版本测试在集成拉取请求中运行一次，然后将变更合并到主分支。",
          title: "在合并前验证版本",
        },
        "test-directory-cleanup": {
          description:
            "安装和浏览器测试会删除自己创建的临时目录，并在测试失败时保留诊断文件。",
          title: "自动化测试结束后清理",
        },
      },
      summary:
        "此更新改进了版本发布前的验证流程，以及自动化测试对临时文件的清理。",
      title: "维护更新",
    },
    "v0.11.1": {
      changes: {
        "desktop-release-windows": {
          description:
            "在 macOS、Windows 或 Linux 上更新，即可在桌面使用 v0.11.0 的全部变化；此版本修复了导致 v0.11.0 桌面版无法发布的 Windows 安装程序构建失败。",
          title: "适用于 macOS、Windows 和 Linux 的桌面应用",
        },
      },
      summary:
        "macOS、Windows 和 Linux 应用现已发布，带来 v0.11.0 中宣布的全部内容；此版本修复了导致 v0.11.0 桌面版无法发布的 Windows 安装程序构建失败。",
      title: "v0.11.0 的变化，现在来到你的桌面",
    },
    "v0.11.0": {
      changes: {
        "public-source-licensing": {
          description:
            "源代码已在 github.com/zommehq/pinar 公开发布，采用 Functional Source License, Version 1.1, MIT Future License（FSL-1.1-MIT），是公开的源代码，每次发布后两年转换为 MIT 许可证。Pinar Cloud 现在要求对 2026-11-27 的条款进行新的确认。安装脚本会在安装或执行任何内容之前验证发布清单和每个工件的 sha256。",
          title: "Pinar 公开了源代码",
        },
        "assistant-code-mode": {
          description:
            "设置 PINAR_ASSISTANT_CODE_MODE=on 时，助手会通过代码模式驱动其工具；本地 MCP 现在默认使用它：目录只列出 pinar.search 和 pinar.execute，代理用 JavaScript 编写脚本，每次运行最多尝试写入 50 次（写入立即生效且不具备事务性，结果中会统计成功的写入次数）；每次运行的脚本上限为 20,000 个字符、主机调用上限为 128 次；脚本失败时返回携带状态、代码、写入次数和主机调用的错误，而不是表示成功的结果。Pinar Cloud 也可以通过 PINAR_MCP_CODE_MODE=on 使用同样的两个工具；设置 PINAR_MCP_CODE_MODE=off 则恢复经典目录。",
          title: "助手和 MCP 中的代码模式",
        },
        "assistant-sequence-cards": {
          description:
            "问题和确认不再堆叠在单一输入框中：助手逐个提问，带有步骤计数器（第 n 步，共 m 步）、上一步和下一步导航、跳过和自由文本答案，让你一张卡片一张卡片地浏览。",
          title: "逐步提问和确认",
        },
        "assistant-history-polish": {
          description:
            "回放的轮次保留了问题文本，历史记录会标记卡片文本是由模型编写还是回退，而不是丢弃它；富含 GFM 的前言不再重复问题；回答声称轮次创建了并未实际创建的提议时，会在回复下方标记出来。提示现在以卡片（而不是纯文本选项）询问选择，保留提问和随后的确认，并在轮次的最后一步没有工具的情况下回答；其消息与提示框对齐，废纸篓有自己的悬停区域，OpenAI 回退链新增一个模型。",
          title: "更忠实的助手",
        },
        "ai-settings-model-list": {
          description:
            "AI 设置将你的端点实际公开的模型作为列表提供，自由文本作为替代。模型按类型筛选（助手用的语言模型、语音用的转录模型），未知类型不再从字段中隐藏模型，保存「已停用」时确认 AI 已关闭而不再要求密钥。保存而不测试时，确认不再声称已测试连接。对 OpenCode Go 端点的本地调用现在会发送会话标头，因此聊天、转录、模型列表、连接测试和图钉图片描述都能工作。",
          title: "适合你端点的模型列表",
        },
        "voice-recording-bar": {
          description:
            "图钉评论编辑器现在显示带波形和已用时间占上限（“N / 120 秒”）的录音条，与扩展一致，录音结束时电平表会干净地关闭。",
          title: "与扩展一致的语音栏",
        },
        "cloud-shot-privacy": {
          description:
            "截图现在只会提供给创建它的会话：链接缓存是私有的，服务器会组装截图 URL，Pinar Cloud 不再信任客户端提供的 shot ID 或字节大小。图像 404 和带令牌的读取不再被缓存，并且每个会话的 ID 会在访问其图像之前原子地保留。",
          title: "云端截图仅属于其会话",
        },
        "local-collections-api": {
          description:
            "本地服务器现在可以回答 GET /api/collections/:id，因此脚本和工具可以直接获取集合，而不是只盲目地列出或创建。CLI 和托盘应用还会把本地服务器的绑定固定在 127.0.0.1，即使环境中导出了 HOST 或 NITRO_HOST，它也仍然只能从本机访问。在自托管的 EdgeR 安装中，安装器现在会把 AI_BASE_URL 和 S3_ENDPOINT 背后的主机（仅 https，不重复）加入部署清单的 allowNet 出站允许列表。",
          title: "本地读取集合，并收紧服务器主机",
        },
      },
      summary:
        "助手现在按步骤提问和确认，保留历史忠实性，并在达到步骤上限时也能回答。本地 MCP 现在默认使用代码模式，Pinar Cloud 则通过 PINAR_MCP_CODE_MODE=on 提供它；AI 设置提供经过筛选的模型列表，语音栏与扩展一致，云端截图仅属于其会话，Pinar 在 FSL-1.1-MIT 下公开了源代码，Pinar Cloud 要求新的确认。",
      title:
        "逐步提问的助手、MCP 代码模式与源代码公开的 Pinar",
    },
    "v0.10.1": {
      changes: {
        "assistant-history-view": {
          description:
            "会话历史会占满助手面板，并提供返回、当前会话的高亮，以及加载、空和重试状态。",
          title: "在独立视图中打开历史",
        },
        "assistant-history-preservation": {
          description:
            "历史打开期间，您的草稿、阅读位置和进行中的回答都会保持原样。Esc 会单独关闭删除确认，而不是历史，窄屏上也是如此。",
          title: "返回而不丢失您的位置",
        },
      },
      summary: "浏览会话，不会挤占当前回答。",
      title: "会话历史拥有独立视图",
    },
    "v0.10.0": {
      changes: {
        "assistant-batches": {
          description:
            "助手会把会话的移动和集合的删除归入一个提议。确认之前，你可以打开完整列表、筛选并移除条目。更新选择会创建一个新的提议，而不会执行它。删除集合时，其中的会话和图钉会保留在收件箱中。",
          title: "审阅批次并只确认一次",
        },
        "assistant-batch-results": {
          description:
            "每个批次都会显示进度和各个条目的结果。当某些条目失败时，你可以为已确认失败或未尝试的条目准备一个新的提议，而不会重复成功的条目。已完成的移动会保留可用的撤销。如果结果不确定，重试前先查看它；不会提供自动重试。",
          title: "跟踪进度并查看部分结果",
        },
        "assistant-response-order": {
          description:
            "提议卡片会先于完整说明出现，包括助手仍在书写时。文本仍在继续时，你可以确认一个已准备好的提议。停止回答时，已准备好的提议仍会保留可用，你选择的滚动位置也会得到保留。",
          title: "在提议卡片之后阅读说明",
        },
        "capture-export-order": {
          description:
            "复制的会话上下文会按创建顺序列出其捕获，并将对应的页面文本、图钉和 viewer 引用保持在一起。捕获和图钉的标识符会保留。",
          title: "按创建顺序复制捕获",
        },
      },
      summary:
        "审阅批次并确认一次即可，跟踪每个结果，在提议卡片之后阅读说明。复制的捕获会保持创建顺序。",
      title: "每个批次只需确认一次",
    },
    "v0.9.8": {
      changes: {
        "macos-install-launcher": {
          description:
            "分发的 macOS 应用现在包含正常的启动器，因此退出 Pinar 后，下次打开会像往常一样正常。从 checkout 运行的安装程序在替换正在运行的 Pinar 前会先要求你退出，启动后会确认预期的版本确实已启动；如果没有，它会显示找到的内容，而不是看起来像成功。",
          title: "macOS 应用可以正常重新打开，安装程序会确认新版本",
        },
        "agent-session-start": {
          description:
            "在 Pinar 仓库中，启动新的代理会话时，不再显示指向已不存在脚本的项目钩子所产生的错误。Pinar 会像以前一样继续启动本地服务器。",
          title: "Pinar 仓库中的代理会话不再显示旧的钩子错误",
        },
      },
      summary:
        "分发的 macOS 应用现在包含正常的启动器，因此退出 Pinar 后重新打开会像往常一样正常。从 checkout 运行的安装程序会先要求你退出 Pinar，并确认新版本确实已启动。在 Pinar 仓库中，新的代理会话启动时不再显示旧的钩子错误。",
      title: "能正常重新打开的 macOS 应用、会确认新版本的安装程序和没有旧钩子错误的代理会话",
    },
    "v0.9.7": {
      changes: {
        "collection-access": {
          description:
            "共享链接和协作者共用一个对话框：加载时显示骨架屏，空状态清晰明了，卡片会随屏幕宽度自适应。已发布的链接会把复制和撤销操作放在一起。",
          title: "在一个对话框中管理集合访问",
        },
        "assistant-state": {
          description:
            "助手面板打开时，页眉中的助手按钮会保持高亮，即使指针移开也是如此。",
          title: "查看助手何时打开",
        },
        "pricing-clarity": {
          description:
            "区域性价格标签与 Pro 套餐放在一起，试用详情和方案对比更易阅读。价格和试用规则没有变化。",
          title: "查看区域定价和试用详情",
        },
        "agent-connections": {
          description:
            "当请求到达另一个服务器进程时，旧版 MCP 会话仍可继续工作。连接限制在账户之间公平共享。",
          title: "代理连接跨进程保持可用",
        },
        "desktop-updates": {
          description:
            "发布更新时，会先拒绝版本与发布标签不一致的 macOS 或 Windows 清单，再发送任何文件。本地预发布构建会与其自身的产品版本进行核对。",
          title: "发布前验证桌面更新版本",
        },
        "legal-links": {
          description: "/legal 地址现在直接指向服务条款。",
          title: "从法律地址打开服务条款",
        },
      },
      summary:
        "集合共享和协作者管理有了更清晰的加载和空状态。助手面板打开时，助手按钮会保持高亮，价格详情更容易找到，代理连接更可靠，桌面更新元数据在发布前会先经过检查。",
      title: "更清晰的集合访问和更安全的桌面更新",
    },
    "v0.9.6": {
      changes: {
        "assistant-stop": {
          description:
            "停止助手时，现在也会停止服务器上的回答，不再继续运行并锁住对话。已生成的部分回答会保留并标记为已停止。重新打开仍在生成回答的对话时，会显示助手仍在回答。",
          title: "停止按钮也会停止服务器上的回答",
        },
        "assistant-preferences": {
          description:
            "Pinar Cloud 的网页助手可以提出偏好设置修改建议。提案会逐项列出修改前后的值，供你确认，修改后也可以撤销。本地助手不提供此功能。",
          title: "在 Pinar Cloud 中确认和撤销偏好设置修改",
        },
        "api-key-scope-picker": {
          description:
            "在「设置 → API 密钥」中创建密钥时，可以选择「读取」「管理内容」「完全权限」或「自定义」。「自定义」允许按资源选择读取和写入权限。列表会显示每个密钥的权限预设或作用域数量，以及创建它的密钥；历史记录会显示创建和撤销操作。",
          title: "在设置中选择 API 密钥的作用域",
        },
        "cloud-mcp-account-tools": {
          description:
            "拥有相应作用域的 API 密钥可以通过 Pinar Cloud MCP 创建、列出和撤销子密钥，列出、邀请和撤销集合协作者，列出共享内容，以及读取和更新交付偏好设置。子密钥的权限不能超过父密钥，有效期也不能晚于父密钥；撤销父密钥也会撤销其子密钥，密钥操作会记入审计历史。每个账户每小时最多发送 20 次邀请，且只有受邀者本人可以接受。网页助手可以读取共享内容、偏好设置和协作者，但不能管理密钥或邀请协作者。",
          title: "通过 Pinar Cloud MCP 使用更多账户工具",
        },
        "sign-in-errors": {
          description:
            "网站、无需 JavaScript 的表单和扩展程序中的登录错误，现在都会使用你选择的语言显示。验证码错误时，无论其状态如何，都会收到相同的回复。如果扩展程序并非从官方来源安装，会说明如何从 Chrome 应用商店重新安装。",
          title: "使用你的语言显示登录错误",
        },
        "security-hardening": {
          description:
            "公开共享链接只会显示共享者本人拥有的记录。已保存的 AI 提供商密钥只会发送到保存时指定的地址。扩展程序会继续使用已验证身份的本地 Pinar，而不是附近端口上的其他进程；移除提供商密钥后，麦克风会被禁用。过大的语音上传会在读取前被拒绝。",
          title: "更安全的共享、已保存密钥和语音",
        },
        "desktop-downloads": {
          description:
            "如果你使用 v0.9.5 或更早版本，此次更新不会自动安装：请使用安装脚本或 pinar.dev 上的安装程序重新安装一次，之后即可恢复自动更新。桌面应用下载和自动更新现在来自 releases.pinar.dev。Windows 应用使用新的 Bun 运行时，并能更可靠地识别自身正在运行的实例。",
          title: "桌面应用更新需要重新安装一次",
        },
      },
      summary:
        "停止按钮现在也会停止服务器上的回答，Pinar Cloud 支持确认和撤销偏好设置修改，设置中新增 API 密钥作用域选择和历史记录。Cloud MCP 增加了账户工具，登录错误会使用你选择的语言显示，安全性得到增强，桌面应用的下载来源改为 releases.pinar.dev。如果你使用 v0.9.5 或更早版本，此次更新不会自动安装：请使用安装脚本或 pinar.dev 上的安装程序重新安装一次，之后即可恢复自动更新。",
      title: "真正停止回答的停止按钮、设置中的 API 密钥作用域和更多 Cloud MCP 工具",
    },
    "v0.9.5": {
      changes: {
        "sign-in-without-js": {
          description:
            "即使因浏览器较旧、连接缓慢或 JavaScript 被阻止而导致页面未能完成加载，也能使用邮件验证码登录。表单会直接提交，随后页面会显示下一步或错误信息。邮箱地址不会出现在页面地址中。",
          title: "页面未能完成加载时也能通过邮件登录",
        },
        "api-keys": {
          description:
            "设置中的「代理访问」现已更名为「API 密钥」：同一密钥既可供代理通过 MCP 使用，也可用于 API 集成。创建密钥时，可以选择「永不过期」或在日期选择器中选择任意日期，不再受之前最长 90 天的限制。",
          title: "自由选择 API 密钥的有效期",
        },
        "api-key-scopes": {
          description:
            "API 密钥的「读取」「管理」「共享」和「完全权限」现在作为作用域，应用于项目、集合、批次、会话、图钉、评论和共享内容。现有密钥的访问权限保持不变。在 Pinar Cloud 的 MCP 中，每个密钥只能看到其权限允许的工具；你也可以在 MCP 地址中使用 ?toolsets= 进一步缩小列表。错误现在带有固定代码，便于集成识别。新密钥以 pinar_ak_ 开头，以 pak_ 开头的旧密钥仍然有效。",
          title: "API 密钥现在通过作用域运行",
        },
        "voice-web": {
          description:
            "在网页应用中，你可以在图钉和助手中录制语音评论。停止录音后，转写文本会填入输入框，供你检查，不会自动发送。",
          title: "在网页应用中录制语音评论",
        },
        "assistant-panel": {
          description:
            "助手面板经过重新设计：对话会随着回答逐步显示而滚动，建议变成了按钮，修改提案的确认操作也更清晰。每条完整回答都有复制操作。",
          title: "更容易跟上助手对话",
        },
        "extension-voice": {
          description:
            "在扩展程序中，开启转写整理后，整理好的文本会直接填入评论，不再经过建议步骤。该选项位于「捕获」选项卡中，录音期间，发送按钮会替换为停止按钮。",
          title: "扩展程序将整理后的转写文本直接填入评论",
        },
        "windows-tray": {
          description:
            "在 Windows 上，如果已有不同版本的本地服务器正在运行，托盘应用会将其替换，不再一直使用该服务器。",
          title: "Windows 应用会替换不同版本的本地服务器",
        },
      },
      summary:
        "API 密钥保留现有权限，内部改用作用域实现，并支持自选有效期。网页应用新增语音评论，并重新设计了助手面板。即使页面未能完成加载，也能通过邮件登录；扩展程序的语音输入更直接，Windows 应用会替换不同版本的本地服务器。",
      title: "API 密钥、网页应用语音评论和更可靠的登录",
    },
    "v0.9.4": {
      changes: {
        "cloud-own-endpoint-removed": {
          description:
            "Pinar Cloud 不再在「设置 → AI 助手」中提供自有 AI 端点。助手、语音转写、书面复现步骤、图钉搜索和自动选择集合现在都始终使用 Pinar 的 AI 并消耗积分，「使用 Pinar 积分」也不再出现。保存在 Pinar Cloud 中的端点和 API 密钥会随此版本删除。本地应用继续使用你在其中配置的 AI 端点。",
          title: "自有 AI 端点从 Pinar Cloud 移除",
        },
        "ai-legal-shorter": {
          description:
            "隐私政策、服务条款以及服务提供商和子处理者页面不再介绍自有端点，AI 部分也更简短：对于你所截取内容中的第三方数据，你是控制者并对其法律依据负责，包括在使用 Pinar Cloud 的 AI 功能时；Pinar 作为处理者处理这些内容。如果你使用 Pinar Cloud，需要重新接受更新后的文件。",
          title: "法律文件中的 AI 部分更简短",
        },
        "mobile-viewer-settings": {
          description:
            "在手机上，截图查看器中的页面链接会在自己的区域内以省略号截断，并能再次打开页面，不再被查看器的按钮挡住。在设置中，每一行的标题和说明显示在占满宽度的输入框上方，保存提示也不再遮住「保存」按钮。在较大的屏幕上没有变化。",
          title: "修复手机上的页面链接和设置行",
        },
      },
      summary:
        "Pinar Cloud 不再提供自有 AI 端点，已保存的密钥会被删除。法律文件中的 AI 部分更简短，Pinar Cloud 用户需要重新接受。在手机上，截图查看器中的页面链接和设置中的各行恢复正常。",
      title: "Pinar Cloud 的 AI 只用积分，AI 条款更简短",
    },
    "v0.9.3": {
      changes: {
        "collection-create-waits": {
          description:
            "在工作区中，如果在项目加载完成前打开「新建集合」，对话框不会再在什么都没创建的情况下关闭，也不会丢失你输入的名称：在项目加载完成前「创建」保持禁用，名称会留在输入框中。",
          title: "新建集合会等待项目加载",
        },
        "byok-own-address-ignored": {
          description:
            "用 Pinar 自身地址（pinar.dev）保存的自有端点不再被助手和其他 AI 功能使用：这些请求改由 Pinar 的 AI 处理并消耗积分。要使用你自己的端点，请在「设置 → AI 助手」中保存它的 URL。",
          title: "使用 Pinar 地址的自有端点不再使用",
        },
      },
      summary:
        "新建集合对话框中的「创建」会等待项目加载，并保留你输入的名称。用 Pinar 自身地址保存的自有端点不再使用，这些请求改由 Pinar 的 AI 处理并消耗积分。",
      title: "新建集合会等待项目加载",
    },
    "v0.9.2": {
      changes: {
        "assistant-panel-steps": {
          description:
            "助手工作时，面板会显示它正在做什么，每次查询都是一个步骤：完成的步骤带有勾号，失败的步骤显示“未完成”。回答到达后，这些步骤会收起为一行，例如“3 个步骤”，你可以展开查看。20 秒没有进展时，面板会提示比平时花的时间更长。停止回答会保留已经写出的内容，并标记为“回答已中断”，同时提供“重试”。回答中的代码块带有复制按钮，失败的回答会在消息旁以图标显示“重试”，积分不足时会显示带购买链接的专用卡片。",
          title: "助手会显示每个步骤并保留被中断的回答",
        },
        "sidebar-count-cap": {
          description:
            "在工作区侧边栏中，会话数量超过 999 时现在显示为“999+”，在手机和较大屏幕上都不再遮住名称或操作按钮。屏幕阅读器仍会读出完整数量。",
          title: "侧边栏中超过 999 的数量显示为 999+",
        },
      },
      summary:
        "助手面板会把每次查询显示为一个步骤，在回答到达后折叠这些步骤，耗时比平常久时会提示，并保留被中断的回答，可以重试。侧边栏中超过 999 的数量显示为“999+”。",
      title: "助手会显示每个步骤并保留被中断的回答",
    },
    "v0.9.1": {
      changes: {
        "byok-test-before-save": {
          description:
            "在「设置 → AI 助手」中，「测试并保存」会在把你的端点保存到 Pinar Cloud 之前测试你填写的 URL、密钥和模型，只有至少一项能力通过时才保存；如果都没有通过，则不会保存任何内容，之前的配置保持不变。「测试连接」会对已保存的端点再次测试，并且只有你点击的按钮会显示进度。",
          title: "你自己的端点在保存前先测试",
        },
        "assistant-slow-models": {
          description:
            "助手不再在固定的 60 秒后结束回答：只要模型仍在回应就会等待，并在 1 分钟没有任何回应、同一次尝试达到 3 分钟或总计达到 4 分钟时停止，并提供“重试”。出错后，“查询中…”不再留在对话中。页头的助手按钮现在只显示图标，没有背景。",
          title: "助手会等待仍在回应的较慢模型",
        },
      },
      summary:
        "你在 Pinar Cloud 的自有端点会在保存前先测试，并且只有你点击的按钮会显示进度。只要较慢的模型仍在回应，助手就会等待；出错后不再显示“查询中…”；页头的助手按钮现在只显示图标。",
      title: "自有端点保存前先测试，助手会等待较慢的模型",
    },
    "v0.9.0": {
      title: "Pinar Cloud 中的自有 AI 端点",
      summary:
        "Pinar Cloud 的 Pro 账户可以注册自己的 AI 端点；助手、复现和语音的 AI 错误现在会显示原因并提供选择；法律文件描述了该端点，在 Pinar Cloud 中需要再次接受；手机上侧边栏的数量也不再遮住操作按钮。",
      changes: {
        "own-ai-endpoint": {
          title: "Pinar Cloud 中的自有端点（Pro）",
          description:
            "在 Pinar Cloud 中，Pro 账户可以在「设置 → AI 助手」中注册自己的端点：HTTPS 基础 URL、API 密钥，以及用于聊天、嵌入和转写的可选模型。相应的能力通过连接测试时，该功能由这个端点处理，不消耗 Pinar Cloud 积分；能力未通过的功能继续使用 Pinar 的提供商，消耗积分，例外是由该端点处理的回答中的 pins 搜索，它在视觉和嵌入通过时使用端点的视觉和嵌入，未通过时仅按文本进行。端点失败时，助手和书面复现步骤会显示原因，并提供「重试」和「使用 Pinar 积分」；扩展会提供以积分重新发送同一段语音录音。",
        },
        "own-endpoint-legal-update": {
          title: "针对自有端点更新的法律文件",
          description:
            "隐私政策、服务条款和 Service Providers and Subprocessors 页面现在描述了您的自有 AI 端点：提供商由您选择并签约，其处理遵循您与该提供商之间的条款，Pinar 只是把您的请求转发给它。处理在该提供商处理数据的地方进行，可能位于巴西境外。该端点的提供商不是 Pinar 的子处理者。如果您使用 Pinar Cloud，需要再次接受更新后的文件。",
        },
        "sidebar-count-on-phones": {
          title: "手机上侧边栏的数量不再遮住操作按钮",
          description:
            "在手机上，工作区侧边栏中收件箱和集合各行的操作按钮（⋮）始终可见，而会话数量曾显示在它上面。现在数量显示在按钮旁边，过长的名称会在数量之前截断。在较大的屏幕上没有变化。",
        },
      },
    },
    "v0.8.1": {
      title: "Pinar Cloud 中的语音和文字步骤恢复可用",
      summary:
        "Pinar Cloud 再次支持语音评论转写和生成文字复现步骤。",
      changes: {
        "cloud-voice-restored": {
          title: "语音转写和“生成文字步骤”已恢复",
          description:
            "在 0.8.0 版本中，由于服务器故障，Pinar Cloud 无法使用语音转写和“生成文字步骤”。现在两者都已恢复，使用相同的 Pinar Cloud AI 积分：语音 60 秒以内使用 1 积分，61 到 120 秒使用 2 积分，每次生成文字步骤使用 1 积分。本地应用没有变化。",
        },
      },
    },
    "v0.8.0": {
      title: "为您的捕获而生的助手",
      summary:
        "工作区新增的聊天助手会回答有关您工作的问题，并在您确认后整理内容；捕获选项会替您选择集合；Pinar Cloud 的所有 AI 功能都使用 AI 积分；隐私政策、服务条款和 Service Providers and Subprocessors 页面已更新，使用 Pinar Cloud 的用户需要重新接受更新后的文件。",
      changes: {
        "assistant": {
          title: "就您的捕获向助手提问",
          description: "工作区中新增的聊天功能可在本地应用和 Pinar Cloud 中使用，能回答有关您的项目、集合、会话、批次和标注的问题，包括标注截图中显示的内容。它还能创建、重命名、移动、删除、评论、完成和重新打开内容，但始终以提议的形式进行：在您确认之前什么都不会改变，部分操作还可以在同一张卡片上撤销。在本地应用中，它使用您在设置中配置的 AI。",
        },
        "automatic-capture-destination": {
          title: "Pinar 为新捕获选择集合",
          description: "在「设置 → 捕获」中开启「自动选择集合」后，Pinar 会把每个新捕获放入您已有的某个集合。不确定时，捕获会进入收件箱，同一批次的捕获会放在一起。以这种方式归档的会话会显示一个标记；移动会话即可更正选择并移除标记。此选项需要 AI 可用。如果在 AI 不可用时此选项仍保持开启，新捕获会进入收件箱；要自己选择目标，请关闭此选项。",
        },
        "assistant-credits": {
          title: "Pinar Cloud 的所有 AI 功能都使用积分",
          description: "在 Pinar Cloud 中，所有 AI 调用现在都发生在被计费的行动中。助手属于 Pro，每条消息使用 3 个 AI 积分；回复失败时积分会退还，确认或撤销提议不收取任何费用。生成文字复现步骤现在每次使用 1 个积分；生成失败会退还，没有积分时请求会被拒绝。开启集合自动选择后，AI 为每个捕获选择集合时使用 1 个积分（回答是收件箱时同样使用）；选择失败或超时未决会退还积分，没有积分时不会调用 AI，捕获会进入收件箱。重新上传同一捕获不会再次计费。索引不再在后台进行：标注只在助手回复消息时被索引，这已由它的 3 个积分覆盖，自动选择使用已有的索引。",
        },
        "legal-update": {
          title: "法律文件更新",
          description:
            "隐私政策、服务条款和 Service Providers and Subprocessors 页面已更新。现在这些文件描述了 Pinar Cloud 的 AI 功能如何经由 Vercel AI Gateway 访问 AI 提供商、您的内容中的第三方数据（捕获页面上的内容和协作者评论）由您作为控制者负责、Pinar 作为处理者进行处理、托管服务运行在德国的服务器上，以及服务使用的 Cookie（Pinar 不使用广告或分析 Cookie）。如果您使用 Pinar Cloud，需要再次接受更新后的文件。",
        },
      },
    },
    "v0.7.4": {
      title: "Pinar Cloud 从一开始就显示正确的按钮",
      summary:
        "登录 Pinar Cloud 后，网站页眉不会再先显示“登录”再切换为“打开应用”，Pro 账户也不会再看到“支持 Fair Source 开发”卡片一闪而过。",
      changes: {
        "signed-in-header": {
          title: "已登录时不再闪现“登录”",
          description:
            "Pinar Cloud 现在会在准备页面时识别你的会话，因此页眉从一开始就显示“打开应用”，Pro 账户的“支持 Fair Source 开发”卡片会保持隐藏，而不是出现后又消失。如果暂时无法确认你的会话，页眉会等待，而不是显示“登录”，并在稍后再次确认。",
        },
      },
    },
    "v0.7.3": {
      title: "从菜单安装的更新，以及使用自有 AI 时更清晰的语音",
      summary:
        "在 Pinar 菜单中选择更新后，现在会安装更新并重新打开 Pinar。本地应用会检查您的转写模型并说明语音失败的原因，帮助中心也涵盖了 Pinar 的更多内容。",
      changes: {
        "desktop-updates": {
          title: "从 Pinar 菜单安装更新",
          description:
            "在 Pinar 菜单中选择更新项后，现在会安装已下载的版本并重新打开 Pinar，本地服务器也会以新版本重启。之前的版本会直接关闭而不更新，因此请从下载页面手动安装一次此版本；之后的更新都可以通过菜单完成。如果更新无法开始，Pinar 会保持打开，并在菜单中提示。",
        },
        "local-voice-checks": {
          title: "使用自有 AI 的语音会说明问题所在",
          description:
            "在本地应用中，「设置 → AI 助手」里的「测试连接」和「保存」现在除了主模型，还会检查转写模型，并说明转写失败的原因，例如 API 密钥不允许转写音频。即使只有转写失败，设置仍会保存；在本地模式下失败的语音评论也不再要求将扩展连接到 Pinar Cloud。",
        },
        "help-center": {
          title: "更完整的帮助中心",
          description:
            "帮助中心现在涵盖桌面应用的更新、智能体会话钩子、通过 MCP 将智能体连接到本地应用、智能体 API 密钥、在本地应用中使用自有 AI、集合协作、在本地应用和 Pinar Cloud 之间迁移数据，以及会话无法完成时显示的消息。几处与 Pinar 不再相符的说明也已更正。",
        },
      },
    },
    "v0.7.2": {
      title: "Pinar Cloud 迁移到新的托管环境",
      summary:
        "Pinar 的云服务现在运行在新的托管环境上。账户、捕获、购买和额度保持不变，你无需任何操作。",
      changes: {
        "cloud-hosting": {
          title: "云服务的新托管环境",
          description:
            "共享捕获、语音转写、AI 建议、登录邮件和支付现在运行在新的托管环境上。迁移期间，保存数据的操作可能会有几分钟无法使用。",
        },
      },
    },
    "v0.7.1": {
      title: "Windows 上更稳定的 Pinar 托盘",
      summary:
        "Windows 托盘在被强制关闭后可以重新启动，退出更快，后台工作更少，并会在其运行时的内存增长拖慢电脑之前自行替换。",
      changes: {
        "tray-reliability": {
          title: "托盘总能启动，退出更快",
          description:
            "通过任务管理器结束托盘后，Pinar 可能拒绝再次启动，直到手动删除锁文件；现在它能识别旧托盘已不存在。从托盘菜单退出时不再等待后台计时器，托盘也不再每两秒重建菜单并重新读取开机启动设置。",
        },
        "tray-memory-guard": {
          title: "防止托盘内存增长",
          description:
            "托盘底层的桌面运行时即使空闲也会持续占用内存。在上游修复之前，托盘每五分钟检查一次自身内存，超过 2 GB 时会悄悄用新的托盘替换自己。本地服务器保持运行，捕获和智能体不会中断。",
        },
      },
    },
    "v0.7.0": {
      title: "带语音的本地 AI、通往 Pinar Cloud 的路径，以及更清晰的捕获目标",
      summary:
        "Pinar Local 再次通过你自己的 OpenAI 兼容端点使用 AI，并新增语音评论。你可以把本地工作带到 Pinar Cloud，在一个菜单中选择捕获保存的位置，并了解登录验证码为何没有送达。",
      changes: {
        "local-ai-voice": {
          title: "支持语音评论的本地 AI 和 BYOK",
          description:
            "Pinar Local 的“设置 → AI”可连接本地服务器或你自己的 OpenAI 兼容提供商，密钥保存在系统凭据库中。配置转写模型后，扩展在本地模式下录制语音评论，由本地服务器转写，并可选择把转写整理成评论和验收标准。不消耗 Pinar 额度。",
        },
        "local-to-cloud-import": {
          title: "把本地工作带到 Pinar Cloud",
          description:
            "“设置 → 数据”可将 Pinar Local 的项目、集合、批次、会话和截图导出为一个文件。在 Pinar Cloud 中，同一部分会逐个会话导入该文件，并显示进度和取消按钮。再次导入同一文件会更新已导入的内容，而不会重复。",
        },
        "capture-destination-picker": {
          title: "在一个菜单中选择捕获目标",
          description:
            "应用和扩展选项通过一个级联菜单选择新捕获的保存位置：先选项目，再选集合，支持搜索和图标，并在字段中显示所选路径。选择会在扩展和服务器之间保持同步。",
        },
        "sign-in-delivery-errors": {
          title: "无法发送验证码时给出清晰的错误",
          description:
            "当登录邮件无法送达时，Pinar 现在会用你的语言说明，而不是显示验证码已发送。无论该地址是否有账户，响应都相同。",
        },
        "windows-desktop": {
          title: "更稳定的 Windows 版 Pinar",
          description:
            "Windows 应用会从托盘启动本地服务器，遵循开机启动设置，安装智能体会话钩子，并且在读取 AI 密钥时不再弹出 PowerShell 窗口。",
        },
      },
    },
    "v0.6.0": {
      title: "MCP 完整管理、聚焦交接与更简洁的图钉对话框",
      summary:
        "代理现在可以通过 MCP 管理项目、集合、批次、会话、图钉和评论——在 Local 无需账号，在 Cloud 使用带作用域的密钥。默认情况下，结束会话时紧凑交接只包含仍需处理的图钉，viewer 的图钉对话框也去掉了技术标签页。",
      changes: {
        "mcp-crud": {
          title: "通过 MCP 完整管理会话与组织",
          description:
            "代理可以通过 MCP 创建、读取、更新和删除项目、集合、批次、会话、图钉和图钉评论。Pinar Local 在同一台机器上为代理提供这些操作，无需账号或密钥；Pinar Cloud 会对每个操作应用密钥的权限与作用域。",
        },
        "focused-handoff": {
          title: "聚焦交接，完整详情可随取随用",
          description:
            "默认情况下，结束会话时，只有仍需处理的图钉会进入紧凑交接，并附带页面上下文以便处理；会话的完整详情仍可通过交接中的链接访问。使用 Prompt 复制文本，使用 Link 仅复制会话链接，使用 Off 则不复制任何内容。图钉备注和会话评论仍可按 viewer 在 Local 与 Cloud 中的相同规则编辑。",
        },
        "viewer-technical-tabs-removed": {
          title: "去掉技术标签页的图钉对话框",
          description:
            "viewer 的图钉对话框不再提供技术标签页。图钉上下文现在直接在预览中显示，会话标签页优先打开，把评论、证据和编辑集中在一起。",
        },
      },
    },
    "v0.5.1": {
      title: "面向代理的 Cloud 访问与更清晰的 pin 审阅",
      summary:
        "Pro 账户可以为代理提供限定范围的 Cloud 密钥，并使用手动配置的 MCP 操作。查看器整合了每个 pin 的对话和审阅操作，共享链接的管理也更加清晰。",
      changes: {
        "cloud-agent-access": {
          title: "限定范围的代理密钥",
          description:
            "Pinar Cloud Pro 账户可以创建个人代理密钥，为其设置资源范围、权限和过期时间，查看密钥状态及最后使用时间，并随时撤销。具备读取权限的密钥可以访问其范围内的私有 Markdown 和图片。Pinar Local 不会签发这些密钥。",
        },
        "agent-mcp-operations": {
          title: "通过 MCP 使用 Pinar Cloud 操作",
          description:
            "兼容的 MCP 客户端可以使用 Cloud 操作；使用前需手动配置 HTTP 端点，并通过代理密钥设置 Authorization: Bearer 请求头。可用工具能够读取范围内的项目、集合、会话和批次数据、整理资源，并在密钥具备所需的账户级权限时显式发布或撤销共享链接。不包含 OAuth、自动发现、删除或计费操作。",
        },
        "viewer-sharing-followups": {
          title: "pin 对话与更清晰的共享控制",
          description:
            "查看器会将 pin 的原始备注、后续评论和代理执行结果整合到每个 pin 的对话中。获授权的用户可以发表评论，并完成或重新打开审阅。捕获缩略图可在支持缩放的视图中打开，pin 标签也更加清晰；如果捕获中有未检查的区域，还会显示隐私提醒。共享链接可以发布、复制和撤销；批量撤销仅针对会话的直接链接，不会撤销从项目、集合或批次继承的链接。",
        },
      },
    },
    "v0.5.0": {
      title: "集合审阅者，以及更安静的工作区",
      summary: "Pro 账户可以邀请审阅者加入一个集合。托管 Cloud 遵循该账户当前的方案。打开会话时，查看器会准备复制提示词，工作区列表也会减少后台加载。",
      changes: {
        "cloud-offer-eligibility": {
          title: "Cloud 资格遵循当前方案",
          description: "本地应用和自托管服务器仍然免费。托管的 Pinar Cloud 遵循当前方案以及该账户的资格：新账户可能获得一次临时评估，较早的账户可以保留已有资格。并非每个账户都有同一个截止日期。当方案页提供评估时，为 14 天 Pinar Cloud、最高 250 MB，且无需信用卡。语音转写仍是 Pro 权益。评估期间，存储和 AI 点数附加项需要 Pro。",
        },
        "collection-reviewers": {
          title: "邀请审阅者加入一个集合",
          description: "Pro 账户可以通过电子邮件邀请他人查看并审阅单个集合。受邀者登录后在应用中接受。所有者可以撤销访问。如果所有者的 Pro 结束，该集合仍留在列表中，但审阅会暂停，直到 Pro 再次生效。邀请不覆盖其他集合。",
        },
        "viewer-prompt-ready": {
          title: "打开查看器时，复制提示词已经备好",
          description: "打开分组会话会在后台准备复制提示词。加载时按钮显示正在准备提示词…，失败时显示无法准备提示词。复制提示词仍是主要操作。打开提示 *.md 仍留在会话菜单中。",
        },
        "quieter-workspace-refresh": {
          title: "工作区列表的刷新不再那么频繁",
          description: "会话列表现在大约每 30 秒检查一次外部变更，而不是每隔几秒。回到标签页，或进行创建、移动、删除、共享时，批次和共享链接会立即刷新。已经共享的会话在这些刷新之间仍保持共享标记。",
        },
      },
    },
    "v0.4.7": {
      title: "在扩展设置中登录云端",
      summary: "扩展使用已在网站创建的账户，通过邮件验证码登录 Pinar Cloud。设置现分为“偏好设置”和“捕获”。",
      changes: {
        "extension-cloud-account-settings": {
          title: "邮件登录与更清晰的设置",
          description: "请先在 pinar.dev 创建账户，再到扩展的远程服务器设置中获取邮件验证码。法律条款在网站上接受。偏好设置包含存储位置、语言和主题；捕获包含向代理交付内容和隐私选项。",
        },
      },
    },
    "v0.4.6": {
      title: "优化邮箱登录和 Pro 权益",
      summary: "邮箱验证页面的法律提示更加简洁。获赠 Pro 的账户可使用标准套餐额度。",
      changes: {
        "sign-in-and-complimentary-pro": {
          title: "邮箱验证和 Pro 权益",
          description: "登录页面不再显示法律文件版本，切换邮箱按钮改为描边样式。获赠 Pro 的账户可使用标准的 Pro 存储空间和 AI 点数。",
        },
      },
    },
    "v0.4.5": {
      title: "更清晰的页脚和账户菜单",
      summary: "首页页脚现在紧跟内容。账户菜单只显示可用的套餐和账单操作。",
      changes: {
        "landing-footer-and-account-menu": {
          title: "减少首页空白",
          description: "支持卡片和页脚紧跟内容。没有 Stripe 客户记录的 Free 账户可以查看套餐；没有账单的账户不再显示不可用的账单链接。",
        },
      },
    },
    "v0.4.4": {
      title: "邮箱账户与年度方案",
      summary: "Pinar Cloud Free 现在通过邮箱验证码开始使用。Pro 只提供年度价格，保留期、存储空间和附加包说明更加清晰。",
      changes: {
        "email-first-cloud": {
          title: "通过邮箱登录 Cloud",
          description: "使用邮件中的六位验证码创建 Free 账户或登录。临时邮箱域名会被阻止，自有域名可以使用，扩展程序也不再生成临时登录码。",
        },
        "annual-only-pricing": {
          title: "仅提供 Pro 年度方案",
          description: "新的 Pro 订阅在巴西为每年 99 雷亚尔，其他地区为每年 29 美元。现有订阅保留原价格。Free Cloud 内容保留 30 天；Pro 包含 2 GB 空间和首次赠送的 500 个 AI 积分。月付和 Founder 套餐已下架，价格页的法律说明移至页脚。",
        },
      },
    },
    "v0.4.3": {
      title: "版本旁不再显示位置标签",
      summary: "设置里只显示版本号。网址本身已经说明你是在云端还是在这台电脑上。",
      changes: {
        "version-without-runtime-badge": {
          title: "版本旁边的云端标签已去掉",
          description: "关于页面不再在版本号旁边重复云端或本地。网站地址已经表明当前使用的是哪一种。",
        },
      },
    },
    "v0.4.2": {
      title: "扩展保持登录",
      summary: "当浏览器里同时有 Pinar 网站会话时，扩展不再显示 Unauthorized。",
      changes: {
        "extension-session-isolation": {
          title: "扩展登录与网站分开",
          description:
            "远程存储使用扩展自己的凭据。只有扩展没有发送凭据时才会使用网站会话，因此过期的网站登录不会挡住扩展。",
        },
      },
    },
    "v0.4.1": {
      title: "可持续的 AI 点数与更合适的存储空间",
      summary:
        "Pro 现在首次提供一次性的 500 个 Pinar Cloud AI 点数和 2 GB 云存储。附加包更小、更清晰，保持 12 个月有效期，不再每月补充点数。",
      changes: {
        "sustainable-ai-credits": {
          title: "初始 500 个 Pinar Cloud AI 点数",
          description:
            "首次订阅 Pro 会一次性获得 500 个 Pinar Cloud AI 点数。语音转写在 60 秒内使用 1 点，61 到 120 秒使用 2 点；额外点数以 500 点、有效期 12 个月的附加包提供。",
        },
        "right-sized-storage": {
          title: "Pro 含 2 GB，并提供 1 GB 与 5 GB 附加包",
          description:
            "Pro 包含 2 GB 云存储。可购买的存储包现为 1 GB 和 5 GB，可叠加且有效期为 12 个月；此前购买的 5 GB 和 20 GB 配额仍会保留。",
        },
        "storage-expiry-protection": {
          title: "存储到期后的明确处理路径",
          description:
            "如果使用量超过剩余配额，存储到期时会暂停新的上传。超额数据享有 30 天宽限期，并可恢复至第 90 天，之后才会进入单独审计的清理流程候选范围。",
        },
      },
    },
    "v0.4.0": {
      title: "连续捕获、统一审阅，以及每个图钉上的 AI",
      summary:
        "捕获会话现在可以跨页面持续进行，并将每张截图和每个图钉保存为一条记录。审阅统一到查看器中，Founder 新购方案已下线，图钉还新增了结构、技术证据和 AI 操作。",
      changes: {
        "continuous-capture-session": {
          title: "跨页面的一个连续会话",
          description:
            "在一个页面添加图钉后继续浏览，最后只需完成一次。Pinar 会在离开页面前捕获每个图钉，跨页面保持连续编号，并在没有批次槽位的情况下将整个过程保存为一个会话。",
        },
        "unified-session-review": {
          title: "一起审阅所有画面和图钉",
          description:
            "多页面会话在一个支持平移缩放的查看器中打开，所有注释都列在侧栏。Tab 审阅当前捕获，Esc 隐藏工具栏，已保存的会话保留在查看器中查看。",
        },
        "founder-retired": {
          title: "Founder 新购方案已下线",
          description:
            "新购买现在仅提供 Free 和 Pro。由于目前没有 Founder 订阅者，迁移会移除该方案；如果发现任何意外的 Founder 账户、购买、授权、捕获或有效预留，则会停止并要求显式处理。",
        },
        "element-structure": {
          title: "每个元素图钉都有结构",
          description:
            "每个元素图钉会保存其 HTML 树、非默认的计算样式、字体、图标和周围元素。查看器在“结构”下显示，并随 pinar-visual-context 代码块一起传递。",
        },
        "technical-evidence": {
          title: "技术证据",
          description:
            "添加图钉时观察到的控制台错误、失败的请求和环境会随图钉列出，标为“交互之后”或“同一页面”。不做任何推断，也不消耗 Pinar Cloud 积分。",
        },
        "pin-diagnosis": {
          title: "在 Pinar Cloud 中诊断图钉（3 积分）",
          description:
            "AI 会根据图钉的结构解释可能原因，并提出带置信度的 CSS 修复。可接受、编辑或丢弃；只有已接受的诊断会随图钉保留。",
        },
        "save-as-component": {
          title: "在 Pinar Cloud 中将图钉保存为组件（10 积分）",
          description:
            "把捕获的元素转换为 HTML + CSS、React + Tailwind 或 Preact + htm，包含文件、依赖、保真度说明、预览、ZIP 下载和 StackBlitz。",
        },
        "step-recording": {
          title: "录制并整理复现步骤",
          description:
            "在页面上按 G 即可录制点击、输入、滚动和导航。重新打开 Pinar，钉住并复制即可附上时间线；再按 G 则丢弃。查看器会把录制内容转换为供本地智能体使用的简洁文字步骤。",
        },
        "collection-design-system": {
          title: "在 Pinar Cloud 中生成集合的设计系统（15 积分）",
          description:
            "从集合的图钉中提取共有的颜色、排版、间距、圆角和阴影。可导出为 CSS 变量、Tailwind 主题、W3C 令牌或 DESIGN.md。",
        },
        "windows-tray-icon": {
          title: "清晰的 Windows 托盘图标",
          description:
            "通知区域图标会按显示缩放所要求的尺寸渲染，因此在 125%、150% 或 200% 下不再模糊。",
        },
      },
    },
    "v0.3.6": {
      title: "菜单栏更新检查现在可见",
      summary:
        "菜单栏应用会显示“正在检查更新”“已是最新”或“检查更新失败”，各带 10 秒倒计时后回到“检查更新”。",
      changes: {
        "tray-update-status": {
          title: "托盘中的更新检查状态",
          description:
            "“检查更新”在运行时显示“正在检查更新”。如果已是最新，会显示“已是最新 (10s)”。如果失败，会显示“检查更新失败 (10s)”。两者倒计时结束后回到“检查更新”。倒计时期间再次点击会重新检查。",
        },
      },
    },
    "v0.3.5": {
      title: "账户选项卡、一次性套餐仅 Founder、更快完成复制",
      summary:
        "扩展的账户选项卡是一行代码条。一次性套餐只有 Founder。捕获会在注释就绪后立即复制，Alt+Enter 与 Ctrl+Enter 相同。",
      changes: {
        "account-tab-options": {
          title: "账户选项卡代码条",
          description:
            "Free 安装用一行图标生成临时代码，倒计时显示在字段下方。付费账户显示邮箱和套餐；退出为描边按钮；管理订阅仅限 Pro。",
        },
        "lifetime-folded-into-founder": {
          title: "Lifetime 即为 Founder",
          description:
            "一次性套餐只有 Pinar Founder。结账仍接受旧的 lifetime_founder 元数据。没有 Lifetime 标签、环境变量或 Stripe Price 别名。",
        },
        "capture-copy-sooner": {
          title: "先复制再保存截图",
          description:
            "Ctrl+Enter、Command+Enter 或 Alt+Enter 会先复制注释和定位信息，同时助手仍在保存截图。粘贴已就绪后，进度不会停在 80%。",
        },
      },
    },
    "v0.3.4": {
      title: "继续即接受现行政策",
      summary:
        "在「套餐」页付款或验证账户验证码，即表示接受当前条款、隐私政策和可接受使用。没有额外对话框。",
      changes: {
        "checkout-policy-acceptance": {
          title: "付款即表示同意",
          description:
            "在「套餐」页开始付费结账会记录当前条款、隐私政策和可接受使用。额外的确认对话框已取消。",
        },
        "sign-in-policy-acceptance": {
          title: "登录即表示同意",
          description:
            "验证账户邮箱验证码会记录相同的现行政策。额外的接受步骤已取消。远程 Free 仍在扩展选项中接受。",
        },
      },
    },
    "v0.3.3": {
      title: "本地账户菜单与不含 AI 的 Free",
      summary:
        "本地工作区使用与 Free 相同的账户弹出菜单。主页在该菜单中，Free 不再包含 AI 积分或摘要。",
      changes: {
        "local-account-menu": {
          title: "本地账户菜单",
          description:
            "本地工作区页脚现在打开与 Free 相同的账户弹出菜单。主页在菜单内。本地没有可退出的云会话，因此不显示退出。",
        },
        "free-without-ai": {
          title: "Free 不含 AI",
          description:
            "Free 不再发放 AI 积分，也不再显示 AI 摘要。摘要仍属于 Pro、Founder 和 Lifetime。套餐与帮助文案与此限制一致。",
        },
      },
    },
    "v0.3.2": {
      title: "完整的 Windows 安装包",
      summary:
        "Windows 下载现为完整的 Setup ZIP。解压后运行 .installer 文件夹旁边的 Pinar-Setup.exe。",
      changes: {
        "windows-setup-zip": {
          title: "完整的 Windows Setup ZIP",
          description:
            "GitHub Releases 现在发布 win-x64-Pinar-Setup.zip，内含 Pinar-Setup.exe 与 .installer 载荷。1.2 MB 的残缺 exe 已不再列出，因为它无法单独完成安装。",
        },
        "windows-help-links": {
          title: "Windows 安装链接",
          description:
            "帮助和选项会下载该 ZIP。解压后请将 .installer 文件夹留在 Pinar-Setup.exe 旁边；若 Windows 显示 SmartScreen，请打开更多信息并选择仍要运行。",
        },
      },
    },
    "v0.3.1": {
      title: "Windows 应用与独立帮助封面",
      summary:
        "从 Windows 通知区域运行 Pinar，下载 Setup 安装程序，并打开各有独立封面的帮助文章。",
      changes: {
        "windows-desktop-app": {
          title: "Windows 桌面应用",
          description:
            "Pinar 现已提供 Windows 托盘应用。下载 win-x64-Pinar-Setup.exe，运行安装程序，并从通知区域启动本地助手——与 macOS 相同的本地捕获流程。",
        },
        "unique-help-covers": {
          title: "独立帮助封面",
          description:
            "27 篇帮助文章现在各有独立封面图，安装、首次捕获、快捷键和账单等指南不再共用同一张截图。",
        },
        "windows-first-run-help": {
          title: "Windows 首次运行帮助",
          description:
            "安装指南现在说明如何越过首次运行的 SmartScreen 拦截：打开“更多信息”，然后选择“仍要运行”。",
        },
      },
    },
    "v0.3.0": {
      title: "更清晰的工作区与捕获流程",
      summary: "轻松整理不断增长的收藏，在统一设置中调整 Pinar，并通过更清晰的视觉反馈和帮助检查每次捕获。",
      changes: {
        "workspace-organization": { title: "工作区整理", description: "嵌套收藏现在可承载更大的资料库，并提供更清晰的层级、可调整大小的导航、紧凑控件以及全部项目视图中的收藏上下文。" },
        "global-settings": { title: "全局设置", description: "专用设置区域统一管理常规、捕获、隐私、界面、主题和复制详细程度偏好。" },
        "capture-feedback": { title: "更清晰的捕获反馈", description: "选择尺寸、自动聚焦的 Pin 评论、图片预览、隐藏区域处理和保存进度让捕获流程更流畅、更可预测。" },
        "help-center": { title: "改进的帮助中心", description: "安装和首次捕获指南更加简洁清晰，图片支持缩放预览，长文章会突出显示当前可见章节。" },
      },
    },
    "v0.2.0": {
      title: "捕获批次与同步的偏好设置",
      summary:
        "把多个页面的捕获归入一个提示词，把所有偏好设置保存在服务器上，并以七种语言完整使用 Pinar。",
      changes: {
        "capture-batches": {
          title: "捕获批次",
          description:
            "按 Alt+Shift+B 开始归组接下来的捕获；再按一次结束并将它们复制为一个提示词。批次位于侧栏的一个文件夹中，Alt+Shift+X 或图标菜单可在不复制的情况下关闭批次。",
        },
        "server-preferences": {
          title: "服务器上的偏好设置",
          description:
            "捕获目标、批次复制、交接格式、隐藏的 URL 键和语言都保存在服务器上，并与扩展保持同步。设置新增了捕获、交接和隐私分区。",
        },
        "localized-everywhere": {
          title: "处处七种语言",
          description:
            "工具栏、图标菜单和交给智能体的提示词都遵循所选语言，与工作区和选项页一致。",
        },
        "progress-toolbar": {
          title: "工具栏中的进度",
          description:
            "Cmd+Enter 将工具栏变为进度条——保存中、完成或错误——截图快门现在只需两帧。结束批次时会以通知报告结果。",
        },
        "about-and-versioning": {
          title: "关于与单一版本",
          description:
            "设置 > 关于显示 Pinar 是什么、当前版本和更新说明。产品只有一个版本号，驱动应用、网站和标签；生产构建只能来自发布标签。",
        },
      },
    },
    "v0.1.5": {
      title: "登录时可靠启动",
      summary:
        "Pinar.app 现在会保留现有的 macOS 登录配置，而不会无谓地重新加载 LaunchAgent。",
      changes: {
        "idempotent-login-setup": {
          title: "幂等的登录启动配置",
          description:
            "托盘应用会先检查 LaunchAgent 是否已经存在再进行配置，避免因 RunAtLoad 再次启动。",
        },
        "preference-preserved": {
          title: "保留偏好设置",
          description:
            "已保存的「登录时启动」偏好在正常启动过程中保持不变，不会反复卸载再加载。",
        },
      },
    },
    "v0.1.4": {
      title: "串行化的 macOS 托盘启动",
      summary:
        "并发的智能体会话钩子不再会创建重复的 Pinar.app 实例或幽灵 Dock 图标。",
      changes: {
        "single-app-instance": {
          title: "单一应用实例",
          description:
            "原子 PID 锁让正在运行的托盘应用保持所有权，重复启动会干净退出。",
        },
        "coordinated-hooks": {
          title: "协调启动钩子",
          description:
            "会话钩子和安装程序现在会串行启动托盘应用并等待就绪，而不再互相抢跑。",
        },
      },
    },
    "v0.1.3": {
      title: "更清晰的账户与 iframe 捕获流程",
      summary:
        "账户管理、iframe 定位、上传去重、公开导航以及托盘启动保护一并打磨完成。",
      changes: {
        "nested-iframe-locators": {
          title: "嵌套 iframe 定位器",
          description:
            "捕获的 DOM 路径现在会保留每一层 frame 边界，嵌套 iframe 内的图钉可以更精确地定位。",
        },
        "single-flight-uploads": {
          title: "单次飞行上传",
          description:
            "重复的捕获请求会共享同一次进行中的上传，避免重复会话和上传竞态。",
        },
        "account-clarity": {
          title: "更清晰的账户信息",
          description:
            "扩展的账户界面现在更容易查看和管理套餐、存储、账单以及法律同意状态。",
        },
        "duplicate-launch-guard": {
          title: "重复启动防护",
          description:
            "智能体会话钩子会在尝试打开另一个实例前，检测 macOS 托盘应用是否已在运行。",
        },
      },
    },
    "v0.1.2": {
      title: "macOS 版 Pinar.app",
      summary:
        "本地 Pinar 体验迁入原生菜单栏应用，内置 helper、登录控制，以及基于 GitHub 的更新。",
      changes: {
        "native-menu-bar-app": {
          title: "原生菜单栏应用",
          description:
            "从 Pinar.app 打开工作区、启动或停止本地服务器、查看活动端口，并控制「登录时启动」。",
        },
        "bundled-local-helper": {
          title: "内置本地 helper",
          description:
            "应用会创建本地 Pinar 目录、运行 helper，并注册受支持的 AI 智能体钩子，无需单独安装守护进程。",
        },
        "automatic-updates": {
          title: "自动更新",
          description:
            "应用会检查通过 GitHub Releases 发布的已签名制品，并拒绝意外降级。",
        },
        "unified-macos-installer": {
          title: "统一的 macOS 安装程序",
          description:
            "公开安装程序现在会下载、安装并启动 Pinar.app，作为 macOS 上受支持的本地产品。",
        },
      },
    },
    "v0.1.1": {
      title: "视觉捕获、云工作区与 Founder",
      summary:
        "首个带标签的产品版本把浏览器标注连接到本地和云工作区、AI 智能体交接、分享、套餐以及隐私控制。",
      changes: {
        "element-and-area-capture": {
          title: "元素与区域捕获",
          description:
            "在 Chrome 中为单个或多个 DOM 元素或自由区域添加图钉、撰写评论、截取屏幕，并复制结构化数据包。",
        },
        "local-helper-and-agent-hooks": {
          title: "本地 helper 与智能体钩子",
          description:
            "回环 helper 存储截图和历史，已安装的会话钩子让受支持的编码智能体随时接收 Pinar 上下文。",
        },
        "cloud-workspace-and-sharing": {
          title: "云工作区与分享",
          description:
            "无密码账户、项目、嵌套集合、捕获查看器，以及未列出的会话、项目和集合链接一并推出。",
        },
        "plans-ai-and-storage": {
          title: "套餐、AI 与存储",
          description:
            "Free、Pro 和限量 Founder 权限引入了云保留期、存储配额、AI 摘要、订阅，以及可选的积分或存储包。",
        },
        "privacy-and-legal-controls": {
          title: "隐私与法律控制",
          description:
            "敏感字段脱敏、手动遮罩、版本化同意以及已发布的服务政策，确立了云端安全边界。",
        },
      },
    },
  },
} satisfies ReleaseLocale;

export default locale;
