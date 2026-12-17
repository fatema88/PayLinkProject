import { BadRequestException } from '@nestjs/common';
import {
  parseCreateSupportTicketInput,
  parseSupportMessageInput,
} from './support.dto';

describe('support DTO parsers', () => {
  it('trims ticket fields and rejects empty or oversized content', () => {
    expect(
      parseCreateSupportTicketInput({
        subject: '  Payment issue ',
        message: '  I need help. ',
      }),
    ).toEqual({ subject: 'Payment issue', message: 'I need help.' });

    expect(() =>
      parseCreateSupportTicketInput({ subject: ' ', message: 'Help' }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseSupportMessageInput({ message: 'x'.repeat(5001) }),
    ).toThrow(BadRequestException);
  });
});
