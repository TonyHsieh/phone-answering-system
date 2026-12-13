import { describe, it, expect } from 'vitest';
import { EstimateIntakeTracker } from '../src/core/intakeTracker.js';

describe('EstimateIntakeTracker (Deterministic Estimate Intake)', () => {
  it('flags streetAddress and cityState as missing when caller provides only a zip code', () => {
    const tracker = new EstimateIntakeTracker();

    tracker.updateFromTurn('Hi, I need lawn mowing for my backyard.');
    expect(tracker.isEstimateActive()).toBe(true);
    expect(tracker.getMissingFields()).toEqual([
      'streetAddress',
      'cityState',
      'zipCode',
      'customerName',
      'phoneNumber'
    ]);

    tracker.updateFromTurn('My zip code is 94582.', 'What is your service address?');
    expect(tracker.getSnapshot().zipCode).toBe('94582');
    expect(tracker.getSnapshot().streetAddress).toBeNull();
    expect(tracker.getSnapshot().cityState).toBeNull();
    expect(tracker.isComplete()).toBe(false);

    const directive = tracker.buildPromptDirective();
    expect(directive).toContain('STILL MISSING: streetAddress, cityState');
    expect(directive).toContain('DO NOT wrap up or say goodbye');
    expect(directive).toContain('street number and street name');
  });

  it('does not mistake yard square footage or incomplete phone numbers for address or phone', () => {
    const tracker = new EstimateIntakeTracker();
    tracker.updateFromTurn('I need sprinkler repair for a 4000 square feet yard.');
    tracker.updateFromTurn('My phone is 925-555-12.');

    expect(tracker.getSnapshot().streetAddress).toBeNull();
    expect(tracker.getSnapshot().phoneNumber).toBeNull();
    expect(tracker.isComplete()).toBe(false);
  });

  it('completes intake once all 6 required fields are collected across turns', () => {
    const tracker = new EstimateIntakeTracker();

    tracker.updateFromTurn('I want an estimate for sod installation.');
    tracker.updateFromTurn('2450 Crow Canyon Road, San Ramon, CA 94582.');
    tracker.updateFromTurn('My name is Sarah Lin and my phone number is 925-555-2345.');

    expect(tracker.isComplete()).toBe(true);
    expect(tracker.getMissingFields()).toEqual([]);
    expect(tracker.getSnapshot()).toEqual({
      serviceRequested: 'sod installation',
      streetAddress: '2450 Crow Canyon Road',
      cityState: 'San Ramon, CA',
      zipCode: '94582',
      customerName: 'Sarah Lin',
      phoneNumber: '+19255552345'
    });
    expect(tracker.formatFullAddress()).toBe('2450 Crow Canyon Road, San Ramon, CA, 94582');
    expect(tracker.buildPromptDirective()).toContain('ESTIMATE INTAKE COMPLETE');
  });

  it('extracts spoken 5-digit zip codes and name replies when prompted by assistant', () => {
    const tracker = new EstimateIntakeTracker();

    tracker.updateFromTurn('I need mulch delivery.');
    tracker.updateFromTurn('Nine four five eight two', 'What is your zip code?');
    tracker.updateFromTurn('1800 Camino Tassajara', 'What is your street address?');
    tracker.updateFromTurn('Danville, California', 'What city and state is that in?');
    tracker.updateFromTurn('Tony Hsieh', 'What is your full name?');
    tracker.updateFromTurn('510-397-8886', 'What is your phone number?');

    expect(tracker.isComplete()).toBe(true);
    expect(tracker.getSnapshot().zipCode).toBe('94582');
    expect(tracker.getSnapshot().streetAddress).toBe('1800 Camino Tassajara');
    expect(tracker.getSnapshot().cityState).toBe('Danville, California');
    expect(tracker.getSnapshot().customerName).toBe('Tony Hsieh');
    expect(tracker.getSnapshot().phoneNumber).toBe('+15103978886');
  });
});
