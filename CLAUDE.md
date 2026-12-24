# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Essential Commands
- `npm run build` - Compile TypeScript to JavaScript in `dist/` folder
- `npm run start` - Run the production bot using compiled code with dotenvx
- `npm run dev` - Start development server using Mastra's dev mode
- `npm test` - Run test using dotenvx and tsx (executes `src/mastra/test.ts`)

### Code Quality
- Uses Biome for linting and formatting with tab indentation and double quotes
- Run Biome check manually: `npx biome check`
- Run Biome format: `npx biome format --write`

## Architecture Overview

### Core Framework
- **Discord.js + Sapphire Framework**: Main Discord bot framework using decorators and command/listener pattern
- **Mastra**: AI orchestration framework that manages agents, tools, and memory
- **Environment**: Uses @t3-oss/env-core for type-safe environment variable validation

### Key Components

#### Discord Bot Structure
- **Entry Point**: `src/server.ts` - Initializes SapphireClient with required intents
- **Commands**: `src/commands/llm.ts` - Slash command `/llm` for AI interactions
- **Listeners**: `src/listeners/reply.ts` - A reply to a bot message continues that conversation; a mention of the bot (or its managed role, which autocomplete lists under the same name) starts a new one

#### AI Agent System
- **Main Agent**: `src/mastra/agents/diacordAgent.ts` - Discord-specific agent using Claude Sonnet 5.6
- **Core Logic**: `src/lib/aiAgent.ts` - AiAgent class managing conversations and streaming responses
- **Past reasoning is not sent back**: Claude Sonnet 5.6 returns a 400 error when a request carries reasoning created under a different system prompt, and ours changes on every reply (current time, working memory). `src/lib/dropReasoning.ts` removes the reasoning of past replies before sending
- **Memory**: Uses LibSQLStore with in-memory database for conversation persistence
- **Tools**: Located in `src/mastra/tools/` including web research, code execution, YouTube analysis
- **Gemini via Vertex AI**: `src/lib/vertexAi.ts` builds both the `@ai-sdk/google-vertex` provider and the `@google/genai` client from a service account key. The Gemini API (AI Studio) moved to prepaid billing in 2026, so the bot calls Vertex AI instead. Deep Think and code execution use `gemini-4-hydrogen`
- **MCP Integration**: Context7 MCP server for documentation retrieval

#### Database & Storage
- **DynamoDB**: Conversation persistence using AWS SDK
- **Read/Write**: `src/db/readConversations.ts` and `src/db/saveConversation.ts`
- The `Conversations` table is keyed by `MessageId` alone, but one reply can span several Discord messages and the user may reply to any of them. The conversation body is stored once under the first message id; every other id (later chunks, generated-image messages) gets a `{ ConversationRef }` alias item that `readConversation` follows one hop. Duplicating the body under each id would multiply write cost and hit the 400KB item limit that much sooner
- `useReplyMessage` collects the ids it creates; callers add the ones they send themselves via `registerMessageId` and pass the whole list to `AiAgent.save`
- **Memory Storage**: In-memory LibSQLStore for Mastra agent memory
- **S3**: Attached images (`src/db/s3.ts`). Discord CDN URLs expire in ~24h, so image bytes are copied to S3 and the conversation stores only an `s3://<key>` reference

#### Image Input
- **Slash command**: `image` / `image2` / `image3` / `image4` attachment options on `/llm`
- **Reply**: images attached to a reply message are picked up automatically
- **`src/lib/discordImages.ts`**: validates attachments (JPEG/PNG/GIF/WebP, 5MB, 4 images max) and uploads them to S3
- **`src/lib/imageStore.ts`**: S3 upload/download plus `hydrateImageParts()`, which swaps `s3://` references for the actual bytes right before the request is sent to the LLM. Expired images are replaced with a text placeholder

#### Image Generation
- **`src/mastra/tools/ImageGenerationTool.ts`**: generates and edits images with OpenAI `gpt-image-2.6-flare`
- Returning the bytes from a tool would blow up the context, so the tool stores the image in S3 and pushes it onto a queue held in `RequestContext` (`src/lib/generatedImages.ts`). `AiAgent` drains the queue while reading the stream and hands each image to the `onImage` callback, which posts it as a standalone Discord message
- To edit an image, the model passes an `s3://` reference: user attachments are listed in `<attachedImages>` on the user message, and generated images come back as the tool result's `ref`

#### Channel Context
- The conversation history only holds exchanges with the bot, so `AiAgent` prepends the 5 messages preceding the call (bot's own messages excluded) to the user message as `<recentChannelMessages>`. It is saved with the conversation, so later turns still see what the bot saw
- **`src/mastra/tools/ChannelHistoryTool.ts`**: lets the model page further back (`before` + `limit`, max 50). Restricted to the calling channel, which is passed through `RequestContext` (`src/lib/channelMessages.ts`)

#### Reminders
- **`src/mastra/tools/ReminderTools.ts`**: `SetReminderTool` / `ListRemindersTool` / `CancelReminderTool`. One-time reminders take `at`, recurring ones take a cron expression evaluated in Asia/Tokyo (≥1 hour interval, 10 per user)
- The tool runs before the reply message exists, so it queues the reminder in `RequestContext`; `AiAgent.save` commits it and gives one-time reminders the reply's message id as `conversationId`
- **`src/lib/reminderScheduler.ts`**: holds every reminder in memory with a `setTimeout`. The `Reminders` DynamoDB table (key `ReminderId`) is only read once at startup (`src/listeners/reminderScheduler.ts`), so running more than one bot process would notify twice
- **`src/lib/notifyReminder.ts`**: one-time reminders continue the original conversation as a reply; recurring ones start a new conversation in the channel, because continuing one conversation forever would hit the 400KB item limit. The model receives `<reminder>` as the user message

#### Conversation Flow
1. User sends `/llm` command, mentions the bot, or replies to bot message
2. Message content moderated via `src/lib/moderation.ts`
3. `AiAgent` processes message through Mastra's Discord agent
4. Streaming response with tool calls displayed to user
5. Conversation saved to DynamoDB for continuity

### Message Handling
- **useReplyMessage**: `src/lib/useReplyMessage.ts` - Manages Discord message updates and chunking
- **Conversation Types**: Defined in `src/lib/conversation.ts`
- **System Prompts**: Located in `src/lib/systemPrompt.ts`
- **sliceChunks**: `src/utils/sliceChunks.ts` - splits at line boundaries and closes/reopens code fences across the 2000 character limit, so a code block is never left unterminated

#### Markdown Conversion
- **`src/lib/discordMarkdown.ts`**: rewrites the model's GFM output into the subset Discord can render. Parses with micromark/mdast, replaces unsupported nodes, re-serializes, then restores the escapes Discord-specific syntax must not carry
- Tables become either a monospace table inside a code block (≤4 columns, ≤55 columns wide, measured in East Asian width) or a label-per-record bullet list. Horizontal rules become a `-#` rule, `####`+ headings become bold, images become links, footnotes move to `-#` lines at the end
- Emphasis is normalized to `*`, because GFM's `__bold__` renders as underline in Discord and the model means bold. Underline is therefore not reachable — the system prompt does not advertise it either
- Applied in `convertReplyToText`, **after** `extractLargeCodeBlocks` — otherwise a table converted into a code block would be turned into a file attachment

## Environment Variables Required
- `BOT_TOKEN` - Discord bot token
- `OPENAI_API_KEY` - OpenAI API access
- `GOOGLE_CLOUD_PROJECT` - Google Cloud project that hosts Vertex AI
- `GOOGLE_CLOUD_LOCATION` - Vertex AI location, normally `global`
- `GOOGLE_APPLICATION_CREDENTIALS_JSON` - service account key JSON as a single line (needs `roles/aiplatform.user`)
- `ANTHROPIC_API_KEY` - Anthropic Claude access
- `PERPLEXITY_API_KEY` - Perplexity API access
- `FIRECRAWL_API_KEY` - Web scraping service access
- `IMAGE_BUCKET_NAME` - S3 bucket for attached images (needs a 30-day lifecycle rule on the `images/` prefix)

## Key Development Notes
- Uses ES modules (`"type": "module"` in package.json)
- TypeScript with strict mode and decorators enabled
- Bot requires Guild, GuildMessages, and MessageContent intents
- Conversation continuity maintained through message ID tracking
- Tools are dynamically loaded from MCP servers and local implementations