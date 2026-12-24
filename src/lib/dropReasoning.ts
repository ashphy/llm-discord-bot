import type { ModelMessage } from "ai";

/**
 * 過去の応答から思考（reasoning）を取り除いたコピーを返します
 *
 * Claude Sonnet 5.6 は、思考を作ったときからシステムプロンプト・ツール・過去の
 * メッセージが変わっていると、その思考を含むリクエストを 400 エラーで拒否する。
 * システムプロンプトには現在時刻とワーキングメモリーが入り、返信のたびに変わるため、
 * 過去の応答の思考は送り返せない。
 *
 * 応答の途中でツールを呼ぶときの思考は Mastra が送り返すので、ここでは扱わない。
 */
export const dropReasoning = (messages: ModelMessage[]): ModelMessage[] =>
	messages.flatMap((message) => {
		if (message.role !== "assistant" || typeof message.content === "string") {
			return [message];
		}

		const content = message.content.filter((part) => part.type !== "reasoning");
		// 中身が空のメッセージは API に拒否される
		return content.length > 0 ? [{ ...message, content }] : [];
	});
