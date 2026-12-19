import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { Button } from '../src/components/Button'
import { CodeInput } from '../src/components/CodeInput'
import { DeviceRow } from '../src/components/DeviceRow'
import { StatusPill } from '../src/components/StatusPill'
import { Toggle } from '../src/components/Toggle'

describe('Button', () => {
  it('renders its label and fires onClick', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(<Button label="Start session" onClick={onClick} />)
    await user.click(screen.getByRole('button', { name: 'Start session' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('is inert while loading', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(<Button label="Pair" loading onClick={onClick} />)
    await user.click(screen.getByRole('button', { name: 'Pair' }))
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('StatusPill', () => {
  it('announces the connection state', () => {
    render(<StatusPill status="relayed" label="Relayed" />)
    expect(screen.getByRole('status')).toHaveTextContent('Relayed')
  })
})

describe('Toggle', () => {
  it('exposes switch semantics and reports the next value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Toggle on={false} onChange={onChange} label="Keep the screen awake" />)
    const toggle = screen.getByRole('switch', { name: 'Keep the screen awake' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(toggle)
    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe('DeviceRow', () => {
  it('navigates even when the device is offline', async () => {
    // The next screen explains why it cannot connect; a dead row would not.
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <MemoryRouter>
        <DeviceRow name="Living room mini" meta="Offline" presence="offline" onClick={onClick} />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: /Living room mini/ }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('offers the session straight from the card, without opening the detail', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const onStart = vi.fn()
    render(
      <MemoryRouter>
        <DeviceRow
          name="Studio Mac"
          meta="Online · same network"
          presence="online"
          onClick={onClick}
          onStart={onStart}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Online')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start session' }))
    expect(onStart).toHaveBeenCalledOnce()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('has no session button when it is not given one', () => {
    render(
      <MemoryRouter>
        <DeviceRow name="Work PC" meta="Offline" presence="offline" onClick={() => {}} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'Start session' })).not.toBeInTheDocument()
  })
})

function CodeHarness({ onComplete }: { onComplete: (code: string) => void }) {
  const [value, setValue] = useState('')
  return <CodeInput value={value} onChange={setValue} onComplete={onComplete} />
}

describe('CodeInput', () => {
  it('submits automatically on the eighth character', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<CodeHarness onComplete={onComplete} />)

    const input = screen.getByLabelText('Pairing code')
    await user.type(input, 'K7MQ4P2')
    expect(onComplete).not.toHaveBeenCalled()

    await user.type(input, 'X')
    expect(onComplete).toHaveBeenCalledWith('K7MQ4P2X')
  })

  it('uppercases, drops look-alikes and the dash, and never exceeds eight characters', async () => {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(<CodeHarness onComplete={onComplete} />)

    const input = screen.getByLabelText('Pairing code')
    // 0, O, 1, I and L are not in the alphabet; the dash is display-only.
    await user.type(input, 'k7m0O1IL-q')
    expect(input).toHaveValue('K7MQ')

    await user.type(input, '4p2x99')
    expect(input).toHaveValue('K7MQ4P2X')
    expect(onComplete).toHaveBeenCalledWith('K7MQ4P2X')
  })
})
