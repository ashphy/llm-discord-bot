import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { dropReasoning } from "./dropReasoning.js";

describe("dropReasoning", () => {
	it("応答から思考だけを取り除き、テキストとツール呼び出しは残す", () => {
		const text = { type: "text", text: "答え" } as const;
		const toolCall = {
			type: "tool-call",
			toolCallId: "1",
			toolName: "search",
			input: {},
		} as const;
		const messages: ModelMessage[] = [
			{ role: "user", content: "質問" },
			{
				role: "assistant",
				content: [{ type: "reasoning", text: "" }, text, toolCall],
			},
		];

		expect(dropReasoning(messages)).toEqual([
			{ role: "user", content: "質問" },
			{ role: "assistant", content: [text, toolCall] },
		]);
	});

	it("思考しかない応答はメッセージごと取り除く", () => {
		expect(
			dropReasoning([
				{ role: "assistant", content: [{ type: "reasoning", text: "" }] },
			]),
		).toEqual([]);
	});

	it("元の会話履歴は書き換えない", () => {
		const messages: ModelMessage[] = [
			{
				role: "assistant",
				content: [
					{ type: "reasoning", text: "" },
					{ type: "text", text: "答え" },
				],
			},
		];
		const before = structuredClone(messages);

		dropReasoning(messages);

		expect(messages).toEqual(before);
	});
});
