import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

// The suite has no DOM or CSS engine, so this asserts the rendered classes:
// the scrollbar is the only way to reach overflowing tabs on narrow screens.
const renderTabsList = () =>
	renderToStaticMarkup(
		createElement(
			Tabs,
			{ defaultValue: "general" },
			createElement(
				TabsList,
				null,
				createElement(TabsTrigger, { value: "general" }, "General"),
			),
		),
	);

const tabsListClasses = (markup: string) => {
	const match = markup.match(/data-slot="tabs-list"[^>]*class="([^"]*)"/);
	const fallback = markup.match(/class="([^"]*)"[^>]*data-slot="tabs-list"/);
	return (match?.[1] ?? fallback?.[1] ?? "").split(" ");
};

describe("TabsList overflow", () => {
	it("scrolls horizontally with a visible scrollbar", () => {
		const classes = tabsListClasses(renderTabsList());

		expect(classes).toContain("overflow-x-auto");
		expect(classes).not.toContain("no-scrollbar");
	});
});
