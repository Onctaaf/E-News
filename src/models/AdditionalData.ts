import { WeatherService } from '@services/WeatherService';
import { WeatherData } from '@models/WeatherData';
import { strings } from '@src/resources/strings';

export class AdditionalData {
    weather: WeatherData | null = null;
    volume: number;

    constructor(volume: number = 0) {
        this.volume = volume;
    }

    async initialize(): Promise<void> {
        const weatherService = new WeatherService();
        try {
            this.weather = await weatherService.getCurrentWeather();
        } catch (error) {
            // The page shows a fallback text instead.
            this.weather = null;
            const message = error instanceof Error ? error.message : String(error);
            console.warn(strings.weatherFailed(message));
        }
    }
}
