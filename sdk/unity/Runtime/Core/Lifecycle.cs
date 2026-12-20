using System;

namespace Aries
{
    public enum LifecycleState
    {
        Foreground,
        Background
    }

    public interface ILifecycle
    {
        LifecycleState CurrentState { get; }
        IDisposable Subscribe(Action<LifecycleState> listener);
    }

    public sealed class ManualLifecycle : ILifecycle
    {
        private event Action<LifecycleState> StateChanged;

        public LifecycleState CurrentState { get; private set; } = LifecycleState.Foreground;

        public void SetState(LifecycleState state)
        {
            if (CurrentState == state) return;
            CurrentState = state;
            StateChanged?.Invoke(state);
        }

        public IDisposable Subscribe(Action<LifecycleState> listener)
        {
            StateChanged += listener;
            return new Subscription(() => StateChanged -= listener);
        }

        private sealed class Subscription : IDisposable
        {
            private Action _unsubscribe;

            public Subscription(Action unsubscribe)
            {
                _unsubscribe = unsubscribe;
            }

            public void Dispose()
            {
                _unsubscribe?.Invoke();
                _unsubscribe = null;
            }
        }
    }
}
