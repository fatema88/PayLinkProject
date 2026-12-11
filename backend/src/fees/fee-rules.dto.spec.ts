import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { FeeType } from '../../generated/prisma/enums';
import { parseCreateFeeRuleDto } from './fee-rules.dto';

describe('parseCreateFeeRuleDto Decimal(12,4) validation', () => {
  function createInput(feeValue: string | Prisma.Decimal) {
    return {
      serviceId: 7,
      feeType: FeeType.Fixed,
      feeValue,
    };
  }

  it('accepts the maximum Decimal(12,4) value from strings and Prisma.Decimal', () => {
    const maximumString = parseCreateFeeRuleDto(
      createInput('99999999.9999'),
    );
    const maximumDecimal = parseCreateFeeRuleDto(
      createInput(new Prisma.Decimal('99999999.9999')),
    );

    expect(maximumString.feeValue.equals('99999999.9999')).toBe(true);
    expect(maximumDecimal.feeValue.equals('99999999.9999')).toBe(true);
  });

  it('rejects string values exceeding Decimal(12,4) precision', () => {
    expect(() =>
      parseCreateFeeRuleDto(createInput('100000000.0000')),
    ).toThrow(BadRequestException);
    expect(() =>
      parseCreateFeeRuleDto(createInput('1.00001')),
    ).toThrow(BadRequestException);
  });

  it('rejects Prisma.Decimal values exceeding Decimal(12,4) precision', () => {
    expect(() =>
      parseCreateFeeRuleDto(
        createInput(new Prisma.Decimal('100000000.0000')),
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      parseCreateFeeRuleDto(createInput(new Prisma.Decimal('1.00001'))),
    ).toThrow(BadRequestException);
  });
});
