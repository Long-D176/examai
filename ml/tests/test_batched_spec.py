import json
from pathlib import Path


def test_batched_distractor_contract():
    spec = json.loads((Path(__file__).parents[1] / 'examai_ml' / 'prompt_spec.json').read_text(encoding='utf-8'))
    batch = spec['distractor_check_batched']
    schema = batch['output_schema']
    assert schema['type'] == 'array'
    assert schema['minItems'] == schema['maxItems'] == 3
    assert schema['items']['required'] == ['letter', 'supported', 'quote']
    assert schema['items']['properties']['letter']['enum'] == spec['answer_letters']
    assert schema['items']['properties']['supported']['type'] == 'boolean'
    assert 'trích nguyên văn' in batch['instruction']
    assert batch['system_prompt'] == spec['distractor_check']['system_prompt']
