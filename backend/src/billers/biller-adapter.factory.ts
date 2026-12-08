import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AquaCoAdapter,
  ElectroCoAdapter,
  TopUpNetAdapter,
  type BillerAdapterStrategy,
} from './biller-adapters';

@Injectable()
export class BillerAdapterFactory {
  private readonly strategies: ReadonlyMap<string, BillerAdapterStrategy> =
    new Map([
      ['electroco', new ElectroCoAdapter()],
      ['aquaco', new AquaCoAdapter()],
      ['topupnet', new TopUpNetAdapter()],
    ]);

  forBiller(name: string): BillerAdapterStrategy {
    const strategy = this.strategies.get(name.trim().toLowerCase());
    if (!strategy) {
      throw new NotFoundException(`No integration is registered for ${name}.`);
    }
    return strategy;
  }
}