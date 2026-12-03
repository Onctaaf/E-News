// src/services/HtmlService.ts

import { FrontPage } from "@models/FrontPage";
import * as fs from "fs";
import * as path from "path";
import { strings } from "@src/resources/strings";
import { projectRoot } from "@src/projectRoot";
import { toPlainParagraphs } from "@utils/ArticleText";

export class HtmlService {
	generateNewHtml(items: FrontPage): string {
		const templateDir = path.join(projectRoot(), "src", "templates");
		const templatePath = path.join(templateDir, "NewTemplate.html");
		const cssPath = path.join(templateDir, "NewStyle.css");

		let html = fs.readFileSync(templatePath, "utf8");
		const css = fs.readFileSync(cssPath, "utf8");

		// A function as replacement: text from a feed may contain "$&" or "$'", which
		// String.replace would otherwise expand into parts of the template.
		const fill = (placeholder: string, value: string): void => {
			html = html.replace(placeholder, () => value);
		};

		function cropAndSplitStory(
			content: string,
			wordLimit: number,
			columnDif: number
		): Array<string> {
			const imageWeightEstimate = 0; // Approximate "height cost" of the image in words
			const croppedContent = cropContentAtWordCount(content, wordLimit);

			// Simple word-based estimate: split at ~40% for left column (title + content)
			const words = croppedContent.split(" ");
			const totalWords = words.length;

			const paragraphRegex = /<p>.*?<\/p>/g;
			let paragraphs = croppedContent.match(paragraphRegex) || [];
			let leftContent = "";
			let rightContent = "";
			let wordCount = 0;
			// split the columns on a </p> tag
			const wordsForLeft = Math.floor(
				(totalWords + imageWeightEstimate) * columnDif
			);
			// Split the content into two parts

			for (let i = 0; i < paragraphs.length; i++) {
				const paragraph = paragraphs[i];
				const paragraphWords = paragraph.split(" ").length;

				if (wordCount + paragraphWords > wordsForLeft) {
					// Assign remaining paragraphs to the right column
					rightContent = paragraphs.slice(i).join("");
					break;
				}

				leftContent += paragraph;
				wordCount += paragraphWords;
			}

			return [leftContent, rightContent];
		}

		function cropContentAtWordCount(
			content: string,
			wordLimit: number
		): string {
			const paragraphRegex = /<\/p>/g;
			let paragraphs = content.split(paragraphRegex);
			let croppedContent = "";
			let wordCount = 0;

			for (const paragraph of paragraphs) {
				const paragraphWords = paragraph.split(" ").length;

				if (wordCount + paragraphWords > wordLimit) {
					break;
				}

				croppedContent += paragraph + "</p>";
				wordCount += paragraphWords;
			}
			return croppedContent;
		}

		// Article HTML comes from a feed and ends up in a browser on the home network.
		// Only the text of its paragraphs is kept.
		const mainContent = toPlainParagraphs(items.mainStory.content ?? "")
			.map((paragraph) => `<p>${paragraph}</p>`)
			.join("");
		const columns = cropAndSplitStory(mainContent, 150, 0.53);
		const weather = items.additionalData.weather;
		const weatherText = weather
			? `${weather.maxTemp}°C - ${weather.weatherCode}`
			: strings.weatherUnknown;
		const halftoneBytes = fs.readFileSync(path.join(templateDir, "Texturelabs_Grunge_265M.jpg"));
		const halftoneUrl = `data:image/jpeg;base64,${halftoneBytes.toString("base64")}`;
		const sub1 = items.subStories[0];
		const sub2 = items.subStories[1];

		fill("{{css}}", `<style>${css}</style>`);
		fill("{{volumeNumber}}", items.additionalData.volume.toString());
		fill("{{weatherData}}", escapeHtml(weatherText));
		fill("{{mainImage}}", escapeHtml(items.mainStory.image ?? ""));
		fill("{{mainStoryTitle}}", escapeHtml(items.mainStory.title ?? ""));
		fill("{{leftContent}}", columns[0]);
		fill("{{rightContent}}", columns[1]);
		fill("{{subStory1Title}}", escapeHtml(sub1?.title ?? ""));
		fill("{{subStory1Image}}", escapeHtml(sub1?.image ?? ""));
		fill("{{subStory2Title}}", escapeHtml(sub2?.title ?? ""));
		fill("{{subStory2Image}}", escapeHtml(sub2?.image ?? ""));
		fill("{{currentDate}}", new Date().toLocaleDateString("nl-NL"));
		// QR codes are generated locally from the article link, not taken from the feed.
		fill("{{qrMain}}", items.mainStory.qrCode ?? "");
		fill("{{qrSub1}}", sub1?.qrCode ?? "");
		fill("{{qrSub2}}", sub2?.qrCode ?? "");
		html = html.split("{{halftoneImage}}").join(halftoneUrl);
		return html;
	}


	// Alternative older version
	generateHtml(items: FrontPage): string {
		const templatePath = path.join(__dirname, "../templates/template.html");
		const cssPath = path.join(__dirname, "../templates/style.css");

		let html = fs.readFileSync(templatePath, "utf8");
		const css = fs.readFileSync(cssPath, "utf8");

		const fullContent = items.mainStory.content;

		function cropAndSplitStory(
			content: string,
			wordLimit: number,
			columnDif: number
		): Array<string> {
			console.log("content: ", content);
			const imageWeightEstimate = 0; // Approximate "height cost" of the image in words
			const croppedContent = cropContentAtWordCount(content, wordLimit);

			// Simple word-based estimate: split at ~40% for left column (title + content)
			const words = croppedContent.split(" ");
			const totalWords = words.length;

			const paragraphRegex = /<p>.*?<\/p>/g;
			let paragraphs = croppedContent.match(paragraphRegex) || [];
			let leftContent = "";
			let rightContent = "";
			let wordCount = 0;
			// split the columns on a </p> tag
			const wordsForLeft = Math.floor(
				(totalWords + imageWeightEstimate) * columnDif
			);
			// Split the content into two parts

			for (let i = 0; i < paragraphs.length; i++) {
				const paragraph = paragraphs[i];
				const paragraphWords = paragraph.split(" ").length;

				if (wordCount + paragraphWords > wordsForLeft) {
					// Assign remaining paragraphs to the right column
					rightContent = paragraphs.slice(i).join("");
					break;
				}

				leftContent += paragraph;
				wordCount += paragraphWords;
			}

			rightContent += "<p>Lees meer op pagina 3</p>";
			return [leftContent, rightContent];
		}

		function cropContentAtWordCount(
			content: string,
			wordLimit: number
		): string {
			const paragraphRegex = /<\/p>/g;
			let paragraphs = content.split(paragraphRegex);
			let croppedContent = "";
			let wordCount = 0;

			for (const paragraph of paragraphs) {
				const paragraphWords = paragraph.split(" ").length;

				if (wordCount + paragraphWords > wordLimit) {
					break;
				}

				croppedContent += paragraph + "</p>";
				wordCount += paragraphWords;
			}
			return croppedContent;
		}

		const sub1CroppedContent = cropContentAtWordCount(
			items.subStories[0].content,
			150
		);
		const sub2CroppedContent = cropContentAtWordCount(
			items.subStories[1].content,
			150
		);

		const columns = cropAndSplitStory(fullContent, 300, 0.53);

		html = html.replace("{{css}}", `<style>${css}</style>`);

		html = html.replace(
			"{{volumeNumber}}",
			items.additionalData.volume.toString()
		);
		html = html.replace(
			"{{weatherData}}",
			items.additionalData.weather?.maxTemp.toString() +
			"°C - " +
			items.additionalData.weather?.weatherCode
		);

		html = html.replace("{{mainStoryTitle}}", items.mainStory.title);
		html = html.replace("{{mainImage}}", items.mainStory.image);
		html = html.replace("{{leftContent}}", columns[0]);
		html = html.replace("{{rightContent}}", columns[1]);

		html = html.replace("{{subStory1Title}}", items.subStories[0].title);
		html = html.replace("{{subStory1Image}}", items.subStories[0].image);
		html = html.replace("{{subContent1}}", sub1CroppedContent);

		html = html.replace("{{subStory2Title}}", items.subStories[1].title);
		html = html.replace("{{subStory2Image}}", items.subStories[1].image);
		html = html.replace("{{subContent2}}", sub2CroppedContent);

		html = html.replace(
			"{{currentDate}}",
			new Date().toLocaleDateString("nl-NL")
		);

		html = html.replace("{{qrMain}}", items.mainStory.qrCode);
		html = html.replace("{{qrSub1}}", items.subStories[0].qrCode);
		html = html.replace("{{qrSub2}}", items.subStories[1].qrCode);

		// html = html.replace('{{subStories}}', subStoriesHtml);

		return html;
	}
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}
