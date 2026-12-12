import { jest } from '@jest/globals';
import {
	AquaCoAdapter,
	BillerConflictError,
	BillerTimeoutError,
	BillerUnavailableError,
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

	it('distinguishes provider conflicts from provider unavailability', async () => {
		const adapter = new ElectroCoAdapter();
		const request = {
			reference: 'PAY-409',
			amount: '100.00',
			fields: { meterNumber: 'MTR-409' },
		};

		fetchMock.mockResolvedValueOnce(
			new Response(JSON.stringify({ status: 'conflict' }), { status: 409 }),
		);
		await expect(adapter.pay(request)).rejects.toBeInstanceOf(
			BillerConflictError,
		);

		fetchMock.mockResolvedValueOnce(
			new Response(JSON.stringify({ message: 'Unavailable.' }), {
				status: 503,
			}),
		);
		await expect(adapter.pay(request)).rejects.toBeInstanceOf(
			BillerUnavailableError,
		);

		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		await expect(adapter.pay(request)).rejects.toBeInstanceOf(
			BillerUnavailableError,
		);

		fetchMock.mockRejectedValueOnce(
			new DOMException('The operation timed out.', 'TimeoutError'),
		);
		await expect(adapter.pay(request)).rejects.toBeInstanceOf(
			BillerTimeoutError,
		);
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

	it('normalizes all supported ElectroCo payment-status outcomes', async () => {
		const adapter = new ElectroCoAdapter();
		const outcomes = [
			['paid', 'Completed'],
			['failed', 'Failed'],
			['pending', 'Pending'],
			['not_found', 'NotFound'],
			['mystery', 'Indeterminate'],
		] as const;

		for (const [providerStatus, expectedStatus] of outcomes) {
			fetchMock.mockResolvedValueOnce(
				new Response(JSON.stringify({ status: providerStatus }), {
					status: 200,
				}),
			);
			await expect(
				adapter.getPaymentStatus({ reference: 'PAY-123' }),
			).resolves.toMatchObject({ status: expectedStatus });
		}

		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('http://electroco.test/v2/payment-status');
		expect(options?.headers).toEqual(
			expect.objectContaining({ 'x-signature': expect.any(String) }),
		);
		expect(JSON.parse(bodyText(options?.body))).toEqual({
			reference: 'PAY-123',
		});
	});

	it('returns Indeterminate for malformed and unrecognized status responses', async () => {
		const electroCo = new ElectroCoAdapter();
		fetchMock.mockResolvedValueOnce(
			new Response('not-json', { status: 200 }),
		);
		await expect(
			electroCo.getPaymentStatus({ reference: 'PAY-BAD-JSON' }),
		).resolves.toMatchObject({ status: 'Indeterminate' });

		const aquaCo = new AquaCoAdapter();
		fetchMock.mockResolvedValueOnce(
			new Response('<Envelope><Body></Body></Envelope>', {
				status: 200,
				headers: { 'content-type': 'text/xml' },
			}),
		);
		await expect(
			aquaCo.getPaymentStatus({ reference: 'PAY-MISSING-STATUS' }),
		).resolves.toMatchObject({ status: 'Indeterminate' });

		const topUpNet = new TopUpNetAdapter();
		fetchMock.mockResolvedValueOnce(
			new Response(JSON.stringify({ status: 'processing_unknown' }), {
				status: 200,
			}),
		);
		await expect(
			topUpNet.getPaymentStatus({ reference: 'PAY-UNKNOWN-STATUS' }),
		).resolves.toMatchObject({ status: 'Indeterminate' });
	});

	it('queries AquaCo payment status using its SOAP request format', async () => {
		fetchMock.mockResolvedValue(
			new Response(
				'<Envelope><Body><PaymentStatusResponse><Status>not_found</Status></PaymentStatusResponse></Body></Envelope>',
				{ status: 200, headers: { 'content-type': 'text/xml' } },
			),
		);
		const adapter = new AquaCoAdapter();

		await expect(
			adapter.getPaymentStatus({ reference: 'PAY-124' }),
		).resolves.toEqual({ status: 'NotFound' });

		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('http://aquaco.test/soap');
		expect(bodyText(options?.body)).toContain(
			'<PaymentStatus><Reference>PAY-124</Reference></PaymentStatus>',
		);
	});

	it('queries TopUpNet payment status and maps accepted to pending', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ status: 'accepted', reference: 'T-125' }), {
				status: 200,
			}),
		);
		const adapter = new TopUpNetAdapter();

		await expect(
			adapter.getPaymentStatus({ reference: 'PAY-125' }),
		).resolves.toEqual({
			status: 'Pending',
			billerReference: 'T-125',
		});

		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('http://topupnet.test/v1/payment-status');
		expect(JSON.parse(bodyText(options?.body))).toEqual({
			reference: 'PAY-125',
		});
	});

	it('selects a concrete strategy by biller name', () => {
		const factory = new BillerAdapterFactory();

		expect(factory.forBiller('ElectroCo')).toBeInstanceOf(ElectroCoAdapter);
		expect(factory.forBiller('AquaCo')).toBeInstanceOf(AquaCoAdapter);
		expect(factory.forBiller('TopUpNet')).toBeInstanceOf(TopUpNetAdapter);
	});

	it('correlates TopUpNet callback references to stable PayLink payment IDs', () => {
		expect(TopUpNetAdapter.paymentIdFromCallbackReference('TOPUP-PAY-51')).toBe(51);
		expect(TopUpNetAdapter.paymentIdFromCallbackReference('TOPUP-PAY-0')).toBeNull();
		expect(TopUpNetAdapter.paymentIdFromCallbackReference('TOPUP-PAY-x')).toBeNull();
	});
});

function bodyText(body: BodyInit | undefined): string {
	if (typeof body !== 'string') {
		throw new Error('Expected the biller request body to be a string.');
	}
	return body;
}
