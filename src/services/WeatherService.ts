import { fetchWeatherApi } from 'openmeteo';
import { WeatherData } from '@models/WeatherData';
import { WeatherCodeMapper } from '@src/utils/WeatherCodeMapper';
import { strings } from '@src/resources/strings';

/** The forecast is a detail of the page. It may not hold up the edition. */
export const WEATHER_TIMEOUT_MS = 10000;

export class WeatherService {
    params = {
        latitude: 52.1583,
        longitude: 4.4931,
        daily: ['weather_code', 'temperature_2m_max', 'precipitation_probability_max'],
        timezone: 'Europe/Berlin',
        forecast_days: 1,
    };

    async fetchAndProcessWeather(): Promise<WeatherData> {
        const url = 'https://api.open-meteo.com/v1/forecast';
        // One deadline for the whole call, including the library's own retries.
        const responses = await fetchWeatherApi(url, this.params, 3, 0.2, 2, {
            signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS),
        });

        const response = responses[0];
        const daily = response.daily();

        const weatherCode = daily.variables(0)!.valuesArray()![0];
        const weatherDescription = WeatherCodeMapper.getDescription(weatherCode);

        return new WeatherData(
            Math.round(daily.variables(1)!.valuesArray()![0]),
            `${daily.variables(2)!.valuesArray()![0]}%`,
            weatherDescription
        );
    }

    async getCurrentWeather(): Promise<WeatherData> {
        try {
            return await this.fetchAndProcessWeather();
        } catch (error) {
            if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
                throw new Error(strings.weatherTimeout(WEATHER_TIMEOUT_MS / 1000));
            }
            throw error;
        }
    }
}
