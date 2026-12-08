import { jest } from '@jest/globals';
import {
	AquaCoAdapter,
	ElectroCoAdapter,
	TopUpNetAdapter,
} from './biller-adapters';
import { BillerAdapterFactory } from './biller-adapter.factory';

describe('Biller adapter strategies', () => {
	const fetchMock = jest.spyOn(globalThis, 'fetch');
	const originalEnvironment = { ...process.env };

	beforeEach(() => {
		fetchMock.mockReset();
		process.env['ELECTROCO_BASE_URL'] = 'http://electroco.test';
		process.env['ELECTROCO_SIGNING_SECRET'] = 'electroco-test-secret';
		process.env['AQUACO_BASE_URL'] = 'http://aquaco.test';
		process.env['TOPUPNET_BASE_URL'] = 'http://topupnet.test';
		process.env['TOPUPNET_CALLBACK_URL'] = 'http://paylink.test/callbacks/topupnet';
	});

	afterAll(() => {
		process.env = originalEnvironment;
		fetchMock.mockRestore();
	});

	it('adapts ElectroCo v2, signing the request and converting EGP to piasters', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ status: 'paid', reference: 'E-123' }), {
				status: 200,
			}),
		);
		const adapter = new ElectroCoAdapter();

		await expect(
			adapter.pay({
				reference: 'PAY-123',
				amount: '352.50',
				fields: { meterNumber: 'MTR-42' },
			}),
		).resolves.toEqual({ status: 'Completed', billerReference: 'E-123' });

		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('http://electroco.test/v2/payments');
		expect(options?.headers).toEqual(
			expect.objectContaining({ 'x-signature': expect.any(String) }),
		);
		expect(JSON.parse(bodyText(options?.body))).toEqual({
			meter_id: 'MTR-42',
			amount_piasters: 35250,
			reference: 'PAY-123',
		});
	});

	it('adapts AquaCo SOAP XML and normalizes its inquiry response', async () => {
		fetchMock.mockResolvedValue(
			new Response(
				'<Envelope><Body><InquiryResponse><Found>true</Found><Amount>350.00</Amount><Reference>A-42</Reference></InquiryResponse></Body></Envelope>',
				{ status: 200, headers: { 'content-type': 'text/xml' } },
			),
		);
		const adapter = new AquaCoAdapter();

		await expect(
			adapter.inquire({ fields: { waterAccountNumber: 'W-42' } }),
		).resolves.toEqual({
			found: true,
			amount: '350.00',
			billerReference: 'A-42',
		});

		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('http://aquaco.test/soap');
		expect(options?.headers).toEqual(
			expect.objectContaining({
				'content-type': expect.stringMatching(/^text\/xml/),
			}),
		);
		expect(bodyText(options?.body)).toContain(
			'<WaterAccountNumber>W-42</WaterAccountNumber>',
		);
	});

	it('adapts TopUpNet asynchronous acceptance and includes the callback URL', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ status: 'accepted', reference: 'T-88' }), {
				status: 202,
			}),
		);
		const adapter = new TopUpNetAdapter();

		await expect(
			adapter.pay({
				reference: 'PAY-88',
				amount: '100.00',
				fields: { phoneNumber: '+201012345678' },
			}),
		).resolves.toEqual({ status: 'Accepted', billerReference: 'T-88' });

		const [, options] = fetchMock.mock.calls[0];
		expect(JSON.parse(bodyText(options?.body))).toEqual({
			phone_number: '+201012345678',
			amount: '100.00',
			reference: 'PAY-88',
			callback_url: 'http://paylink.test/callbacks/topupnet',
		});
	});

	it('selects a concrete strategy by biller name', () => {
		const factory = new BillerAdapterFactory();

		expect(factory.forBiller('ElectroCo')).toBeInstanceOf(ElectroCoAdapter);
		expect(factory.forBiller('AquaCo')).toBeInstanceOf(AquaCoAdapter);
		expect(factory.forBiller('TopUpNet')).toBeInstanceOf(TopUpNetAdapter);
	});
});

function bodyText(body: BodyInit | undefined): string {
	if (typeof body !== 'string') {
		throw new Error('Expected the biller request body to be a string.');
	}
	return body;
}
