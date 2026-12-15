import { describe, expect, it } from 'vitest';
import { CAMPAIGN_FILTER_LABELS, CAMPAIGN_RESULT_LABELS, CAMPAIGN_SEGMENT_LABELS, SPRING_SEGMENTS, springCampaignName } from './campaignLabels';

describe('kampaniya yorliqlari (6-bosqich)', () => {
  it('bahor kampaniyasi nomi: iyundan keyin — keyingi yil bahori', () => {
    expect(springCampaignName(new Date(2026, 11, 15))).toBe('Bahor 2027');
    expect(springCampaignName(new Date(2027, 1, 10))).toBe('Bahor 2027');
    expect(springCampaignName(new Date(2027, 4, 31))).toBe('Bahor 2027');
    expect(springCampaignName(new Date(2027, 5, 1))).toBe('Bahor 2028');
  });

  it('bahor ro‘yxatlari va har natija, filtr uchun yorliq bor', () => {
    expect(SPRING_SEGMENTS).toEqual(['LOST_SEASON', 'CALLBACK', 'FROZEN', 'LEFT']);
    for (const segment of SPRING_SEGMENTS) expect(CAMPAIGN_SEGMENT_LABELS[segment]).toBeTruthy();
    for (const result of Object.keys(CAMPAIGN_RESULT_LABELS)) expect(CAMPAIGN_FILTER_LABELS[result as keyof typeof CAMPAIGN_FILTER_LABELS]).toBeTruthy();
  });
});
