import { StorageService } from './StorageService';
import { NewsItem } from '@models/NewsItem';
import { FrontPage } from '@models/FrontPage';
import { AdditionalData } from '@models/AdditionalData';
import { strings } from '@src/resources/strings';

export interface PickOptions {
    volume?: number;
    persist?: boolean;
    ignoreSeen?: boolean;
}

export class ItemPicker {
    private storageService: StorageService;
    private seenTitles: string[];
    private pickingSeen: string[] | undefined;

    constructor(storageService: StorageService) {
        this.storageService = storageService;
        this.seenTitles = storageService.readSeenTitles() || [];
    }

    async pickItems(
        politiek: NewsItem[],
        formule1: NewsItem[],
        schaatsen: NewsItem[],
        algemeen: NewsItem[],
        options: PickOptions = {},
    ): Promise<FrontPage> {
        this.pickingSeen = options.ignoreSeen ? [] : this.seenTitles;
        try {
            const mainStory = this.chooseMainStory(politiek, formule1, schaatsen, algemeen);
            const subStories = this.chooseSubStories(mainStory, politiek, formule1, schaatsen, algemeen);

            const additionalData = new AdditionalData(options.volume ?? 0);
            await additionalData.initialize();

            if (options.persist !== false && !options.ignoreSeen) {
                this.remember(mainStory, subStories);
            }

            return new FrontPage(mainStory, subStories, additionalData);
        } finally {
            this.pickingSeen = undefined;
        }
    }

    private seenForPick(): string[] {
        return this.pickingSeen ?? this.seenTitles;
    }

    chooseMainStory(politiek: NewsItem[], formule1: NewsItem[], schaatsen: NewsItem[], algemeen: NewsItem[]): NewsItem {
        let mainStory: NewsItem | undefined;
        const seen = this.seenForPick();
        const newPolitiek = politiek.filter(item => !seen.includes(item.title));
        if (newPolitiek.length > 0) {
            mainStory = newPolitiek[0];
        } else {
            const newFormule1 = formule1.filter(item => !seen.includes(item.title));
            if (newFormule1.length > 0) {
                mainStory = newFormule1[0];
            } else {
                const newSchaatsen = schaatsen.filter(item => !seen.includes(item.title));
                if (newSchaatsen.length > 0) {
                    mainStory = newSchaatsen[0];
                } else {
                    const newAlgemeen = algemeen.filter(item => !seen.includes(item.title));
                    if (newAlgemeen.length > 0) {
                        mainStory = newAlgemeen[0];
                    } else {
                        mainStory = politiek[0];
                    }
                }
            }
        }

        if (!mainStory) {
            throw new Error(strings.noMainStory);
        }

        return mainStory;
    }

    chooseSubStories(mainStory: NewsItem, politiek: NewsItem[], formule1: NewsItem[], schaatsen: NewsItem[], algemeen: NewsItem[]): NewsItem[] {
        const categories = [politiek, formule1, schaatsen, algemeen];
        const subStories: NewsItem[] = [];
        const addedCategories = new Set<string>();

        for (const category of categories) {
            if (subStories.length >= 2) break;
            const notAlreadySeen = category.filter(item => !this.seenForPick().includes(item.title));
            const notMainCat = notAlreadySeen.filter(item => item.category !== mainStory.category);
            const newItems = notMainCat.filter(item => !addedCategories.has(item.category));
            if (newItems.length > 0) {
                subStories.push(newItems[0]);
                addedCategories.add(newItems[0].category);
            }
        }

        return subStories;
    }

    remember(mainStory: NewsItem, subStories: NewsItem[]): void {
        const picked = [mainStory.title, ...subStories.map(item => item.title)];
        for (const title of picked) {
            if (!this.seenTitles.includes(title)) {
                this.seenTitles.push(title);
            }
        }
        this.storageService.writeSeenTitles(this.seenTitles);
    }
}
