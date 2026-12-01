import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { getFirebaseApp, emulatorHost, useEmulators } from './app';

let connected = false;

export function getFirebaseFunctions() {
  const functions = getFunctions(getFirebaseApp(), 'asia-southeast2');
  if (useEmulators && !connected) {
    connectFunctionsEmulator(functions, emulatorHost, 5001);
    connected = true;
  }
  return functions;
}
