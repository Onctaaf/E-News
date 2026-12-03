import { AdditionalData } from '@models/AdditionalData';
import { WeatherService } from '@services/WeatherService';
import * as fs from 'fs';

jest.mock('@services/WeatherService');
jest.mock('fs');

describe('AdditionalData', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('volume', () => {
        it('stores the volume it is given and does not write a file', () => {
            const additionalData = new AdditionalData(42);

            expect(additionalData.volume).toBe(42);
            expect(fs.writeFileSync).not.toHaveBeenCalled();
            expect(fs.readFileSync).not.toHaveBeenCalled();
        });
    });

    describe('initialize', () => {
        it('should fetch and set weather data', async () => {
            const mockWeatherData = { temperature: 25, condition: 'Sunny' };
            (WeatherService.prototype.getCurrentWeather as jest.Mock).mockResolvedValue(mockWeatherData);

            const additionalData = new AdditionalData();
            await additionalData.initialize();

            expect(additionalData.weather).toEqual(mockWeatherData);
            expect(WeatherService.prototype.getCurrentWeather).toHaveBeenCalled();
        });

        it('should set weather to null if fetching fails', async () => {
            (WeatherService.prototype.getCurrentWeather as jest.Mock).mockRejectedValue(new Error('API error'));

            const additionalData = new AdditionalData();
            await additionalData.initialize();

            expect(additionalData.weather).toBeNull();
        });
    });
});